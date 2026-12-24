import assert from "node:assert/strict";
import test from "node:test";

import worker from "../src/index.js";

const ALLOWED_ORIGIN = "https://heinz-leiser-ai.github.io";
const CONFIRM_URL =
  "https://heinz-leiser-ai.github.io/Sprech-einfach-website/newsletter-bestaetigt.html";

function makeEnv(overrides = {}) {
  return {
    BREVO_API_KEY: "test-api-key",
    ALLOWED_ORIGINS: ALLOWED_ORIGIN,
    CONFIRM_URL,
    BREVO_LIST_ID: "16",
    BREVO_TEMPLATE_ID: "19",
    BREVO_FIRSTNAME_ATTRIBUTE: "VORNAME",
    NEWSLETTER_RATE_LIMITER: {
      limit: async () => ({ success: true }),
    },
    ...overrides,
  };
}

function newsletterRequest(body, headers = {}) {
  return new Request("https://sprech-api.leiser.ai/newsletter", {
    method: "POST",
    headers: {
      Origin: ALLOWED_ORIGIN,
      "Content-Type": "application/json",
      "CF-Connecting-IP": "203.0.113.10",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

async function withMockFetch(handler, run) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({
      url: String(url),
      init,
      body: init && typeof init.body === "string" ? JSON.parse(init.body) : null,
    });
    return handler(url, init);
  };
  try {
    await run(calls);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("beantwortet OPTIONS-Preflight nur für erlaubte Herkunft", async () => {
  const env = makeEnv();

  const allowed = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/newsletter", {
      method: "OPTIONS",
      headers: { Origin: ALLOWED_ORIGIN },
    }),
    env
  );
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);
  assert.equal(allowed.headers.get("Access-Control-Allow-Methods"), "POST, OPTIONS");

  const blocked = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/newsletter", {
      method: "OPTIONS",
      headers: { Origin: "https://example.com" },
    }),
    env
  );
  assert.equal(blocked.status, 403);
  assert.equal(blocked.headers.get("Access-Control-Allow-Origin"), null);
});

test("meldet gültige Adresse per Brevo DOI an", async () => {
  let capturedPayload = null;
  let capturedHeaders = null;

  await withMockFetch(
    async (url, init) => {
      assert.equal(url, "https://api.brevo.com/v3/contacts/doubleOptInConfirmation");
      assert.equal(init.method, "POST");
      capturedPayload = JSON.parse(init.body);
      capturedHeaders = new Headers(init.headers);
      return new Response("{}", { status: 201 });
    },
    async (calls) => {
      const response = await worker.fetch(
        newsletterRequest({ email: "  Test.Person@Example.CH ", firstName: "  Heinz   Leiser ", consent: true }),
        makeEnv()
      );
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);
      const data = await response.json();
      assert.equal(data.ok, true);
      assert.equal(calls.length, 1);
    }
  );

  assert.deepEqual(capturedPayload, {
    email: "Test.Person@example.ch",
    includeListIds: [16],
    templateId: 19,
    redirectionUrl: CONFIRM_URL,
    attributes: { VORNAME: "Heinz Leiser" },
  });
  assert.equal(capturedHeaders.get("api-key"), "test-api-key");
  assert.equal(capturedHeaders.get("content-type"), "application/json");
});

test("lässt Vorname und Attribut weg, wenn kein Vorname angegeben ist", async () => {
  await withMockFetch(
    async () => new Response("{}", { status: 201 }),
    async (calls) => {
      const response = await worker.fetch(
        newsletterRequest({ email: "ohne-vorname@example.ch", consent: true }),
        makeEnv()
      );
      assert.equal(response.status, 200);
      assert.equal("attributes" in calls[0].body, false);
    }
  );
});

test("weist ungültige E-Mail-Adressen zurück, ohne Brevo aufzurufen", async () => {
  await withMockFetch(
    async () => new Response("{}", { status: 201 }),
    async (calls) => {
      for (const email of ["", "kein-at", "a@b", "a b@example.ch", "test@example", "a..b@example.ch"]) {
        const response = await worker.fetch(
          newsletterRequest({ email, consent: true }),
          makeEnv()
        );
        assert.equal(response.status, 400, email);
        const data = await response.json();
        assert.equal(data.error, "invalid_email");
      }
      assert.equal(calls.length, 0);
    }
  );
});

test("verlangt das Einwilligungs-Häkchen", async () => {
  await withMockFetch(
    async () => new Response("{}", { status: 201 }),
    async (calls) => {
      for (const consent of [false, "yes", undefined]) {
        const response = await worker.fetch(
          newsletterRequest({ email: "test@example.ch", consent }),
          makeEnv()
        );
        assert.equal(response.status, 400);
        const data = await response.json();
        assert.equal(data.error, "consent_required");
      }
      assert.equal(calls.length, 0);
    }
  );
});

test("weist zu lange oder ungültige Vornamen zurück", async () => {
  await withMockFetch(
    async () => new Response("{}", { status: 201 }),
    async (calls) => {
      for (const firstName of ["x".repeat(61), "Heinz <script>"]) {
        const response = await worker.fetch(
          newsletterRequest({ email: "test@example.ch", firstName, consent: true }),
          makeEnv()
        );
        assert.equal(response.status, 400);
        const data = await response.json();
        assert.equal(data.error, "invalid_first_name");
      }
      assert.equal(calls.length, 0);
    }
  );
});

test("Honeypot liefert Erfolg ohne Brevo-Aufruf", async () => {
  await withMockFetch(
    async () => new Response("{}", { status: 201 }),
    async (calls) => {
      const response = await worker.fetch(
        newsletterRequest({
          email: "bot@example.ch",
          consent: true,
          website: "https://spam.example",
        }),
        makeEnv()
      );
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.ok, true);
      assert.equal(calls.length, 0);
    }
  );
});

test("blockt fremde Herkünfte", async () => {
  await withMockFetch(
    async () => new Response("{}", { status: 201 }),
    async (calls) => {
      const response = await worker.fetch(
        newsletterRequest(
          { email: "test@example.ch", consent: true },
          { Origin: "https://boese.example" }
        ),
        makeEnv()
      );
      assert.equal(response.status, 403);
      assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
      assert.equal(calls.length, 0);
    }
  );
});

test("begrenzt Anfragen pro IP", async () => {
  let callsToLimiter = 0;
  const env = makeEnv({
    NEWSLETTER_RATE_LIMITER: {
      limit: async ({ key }) => {
        callsToLimiter += 1;
        assert.match(key, /^newsletter:203\.0\.113\./);
        return { success: callsToLimiter <= 2 };
      },
    },
  });

  await withMockFetch(
    async () => new Response("{}", { status: 201 }),
    async (calls) => {
      const results = [];
      for (let i = 0; i < 3; i += 1) {
        results.push(
          await worker.fetch(
            newsletterRequest(
              { email: "test@example.ch", consent: true },
              { "CF-Connecting-IP": "203.0.113.99" }
            ),
            env
          )
        );
      }
      assert.deepEqual(
        results.map((response) => response.status),
        [200, 200, 429]
      );
      assert.equal(results[2].headers.get("Retry-After"), "60");
      assert.equal(calls.length, 2);
    }
  );
});

test("behandelt Brevo-Duplikate neutral als Erfolg", async () => {
  await withMockFetch(
    async () =>
      new Response(JSON.stringify({ code: "duplicate_parameter", message: "Contact already exists" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      }),
    async () => {
      const response = await worker.fetch(
        newsletterRequest({ email: "schon-da@example.ch", consent: true }),
        makeEnv()
      );
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.ok, true);
      assert.equal(JSON.stringify(data).includes("schon-da@example.ch"), false);
    }
  );
});

test("verbirgt Brevo-Fehler und den API-Key", async () => {
  await withMockFetch(
    async () =>
      new Response(JSON.stringify({ code: "unauthorized", message: "Key test-api-key invalid" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      }),
    async () => {
      const response = await worker.fetch(
        newsletterRequest({ email: "test@example.ch", consent: true }),
        makeEnv()
      );
      assert.equal(response.status, 502);
      const raw = await response.text();
      assert.equal(raw.includes("test-api-key"), false);
      assert.equal(raw.includes("unauthorized"), false);
      const data = JSON.parse(raw);
      assert.equal(data.ok, false);
      assert.equal(data.error, "upstream_error");
    }
  );
});

test("meldet Netzwerkfehler als 502", async () => {
  await withMockFetch(
    async () => {
      throw new Error("network down");
    },
    async () => {
      const response = await worker.fetch(
        newsletterRequest({ email: "test@example.ch", consent: true }),
        makeEnv()
      );
      assert.equal(response.status, 502);
      const data = await response.json();
      assert.equal(data.error, "upstream_unavailable");
    }
  );
});

test("lehnt falschen Content-Type, kaputtes JSON und falsche Methoden ab", async () => {
  await withMockFetch(
    async () => new Response("{}", { status: 201 }),
    async (calls) => {
      const wrongType = await worker.fetch(
        new Request("https://sprech-api.leiser.ai/newsletter", {
          method: "POST",
          headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "text/plain" },
          body: "email=test@example.ch",
        }),
        makeEnv()
      );
      assert.equal(wrongType.status, 415);

      const brokenJson = await worker.fetch(
        new Request("https://sprech-api.leiser.ai/newsletter", {
          method: "POST",
          headers: {
            Origin: ALLOWED_ORIGIN,
            "Content-Type": "application/json",
            "CF-Connecting-IP": "203.0.113.20",
          },
          body: "{kaputt",
        }),
        makeEnv()
      );
      assert.equal(brokenJson.status, 400);

      const wrongMethod = await worker.fetch(
        new Request("https://sprech-api.leiser.ai/newsletter", {
          method: "GET",
          headers: { Origin: ALLOWED_ORIGIN },
        }),
        makeEnv()
      );
      assert.equal(wrongMethod.status, 405);
      assert.equal(wrongMethod.headers.get("Allow"), "POST, OPTIONS");

      assert.equal(calls.length, 0);
    }
  );
});

test("beantwortet Healthcheck und unbekannte Pfade", async () => {
  const health = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/health", { method: "GET" }),
    makeEnv()
  );
  assert.equal(health.status, 200);
  const healthData = await health.json();
  assert.equal(healthData.ok, true);

  const notFound = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/unbekannt", { method: "GET" }),
    makeEnv()
  );
  assert.equal(notFound.status, 404);
});
