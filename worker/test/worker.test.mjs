import assert from "node:assert/strict";
import test from "node:test";

import worker from "../src/index.js";

const ALLOWED_ORIGIN = "https://heinz-leiser-ai.github.io";
const CONFIRM_URL =
  "https://heinz-leiser-ai.github.io/Sprech-einfach-website/newsletter-bestaetigt.html";

const TURNSTILE_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const BREVO_EMAIL_URL = "https://api.brevo.com/v3/smtp/email";

function makeDb({ results = [], failInsert = false, failSelect = false } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      const entry = { sql, args: null };
      calls.push(entry);
      return {
        bind(...args) {
          entry.args = args;
          return this;
        },
        async run() {
          if (failInsert) {
            throw new Error("d1 insert failed");
          }
          return { success: true };
        },
        async all() {
          if (failSelect) {
            throw new Error("d1 select failed");
          }
          return { results };
        },
      };
    },
  };
}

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
    FEEDBACK_RATE_LIMITER: {
      limit: async () => ({ success: true }),
    },
    TURNSTILE_SECRET: "test-turnstile-secret",
    TURNSTILE_SITE_KEY: "test-site-key",
    FEEDBACK_NOTIFY_TO: "info@leiser.ai",
    DB: makeDb(),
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

function feedbackRequest(body, headers = {}) {
  return new Request("https://sprech-api.leiser.ai/feedback", {
    method: "POST",
    headers: {
      Origin: ALLOWED_ORIGIN,
      "Content-Type": "application/json",
      "CF-Connecting-IP": "203.0.113.30",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function validFeedback(overrides = {}) {
  return {
    rating: 5,
    text: "Spart mir jeden Tag viel Tippen.",
    displayName: "Heinz L.",
    role: "Softwareentwickler",
    email: "heinz@example.ch",
    publishConsent: true,
    website: "",
    turnstileToken: "token-ok",
    ...overrides,
  };
}

function turnstileOk() {
  return new Response(JSON.stringify({ success: true }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function brevoMailOk() {
  return new Response(JSON.stringify({ messageId: "mail-1" }), {
    status: 201,
    headers: { "content-type": "application/json" },
  });
}

async function withMockFetch(handler, run) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    let parsedBody = null;
    if (init && typeof init.body === "string") {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = null;
      }
    }
    const call = {
      url: String(url),
      init,
      body: parsedBody,
      rawBody: init && typeof init.body === "string" ? init.body : null,
    };
    calls.push(call);
    return handler(url, init, call);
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

test("beantwortet Preflight für Feedback, Testimonials und Config", async () => {
  const env = makeEnv();

  const feedbackOptions = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/feedback", {
      method: "OPTIONS",
      headers: { Origin: ALLOWED_ORIGIN },
    }),
    env
  );
  assert.equal(feedbackOptions.status, 204);
  assert.equal(feedbackOptions.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);
  assert.equal(feedbackOptions.headers.get("Access-Control-Allow-Methods"), "POST, OPTIONS");

  for (const path of ["/testimonials", "/config"]) {
    const options = await worker.fetch(
      new Request("https://sprech-api.leiser.ai" + path, {
        method: "OPTIONS",
        headers: { Origin: ALLOWED_ORIGIN },
      }),
      env
    );
    assert.equal(options.status, 204, path);
    assert.equal(options.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);
    assert.equal(options.headers.get("Access-Control-Allow-Methods"), "GET, OPTIONS");

    const blocked = await worker.fetch(
      new Request("https://sprech-api.leiser.ai" + path, {
        method: "OPTIONS",
        headers: { Origin: "https://example.com" },
      }),
      env
    );
    assert.equal(blocked.status, 403, path);
    assert.equal(blocked.headers.get("Access-Control-Allow-Origin"), null);
  }
});

test("speichert gültiges Feedback in D1 und benachrichtigt per Brevo", async () => {
  const db = makeDb();
  await withMockFetch(
    async (url, init, call) => {
      if (url === TURNSTILE_URL) {
        return turnstileOk();
      }
      if (url === BREVO_EMAIL_URL) {
        return brevoMailOk();
      }
      throw new Error("Unerwarteter Aufruf: " + url);
    },
    async (calls) => {
      const response = await worker.fetch(
        feedbackRequest(validFeedback({ text: "  Spart mir jeden Tag viel Tippen.\r\nDanke!  " })),
        makeEnv({ DB: db })
      );
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);
      const raw = await response.text();
      assert.equal(raw.includes("heinz@example.ch"), false);
      const data = JSON.parse(raw);
      assert.equal(data.ok, true);
      assert.equal(data.message.includes("Danke"), true);

      assert.equal(calls.length, 2);
      assert.equal(calls[0].url, TURNSTILE_URL);
      const verifyParams = new URLSearchParams(calls[0].rawBody);
      assert.equal(verifyParams.get("secret"), "test-turnstile-secret");
      assert.equal(verifyParams.get("response"), "token-ok");
      assert.equal(verifyParams.get("remoteip"), "203.0.113.30");

      assert.equal(calls[1].url, BREVO_EMAIL_URL);
      assert.equal(new Headers(calls[1].init.headers).get("api-key"), "test-api-key");
      assert.deepEqual(calls[1].body.sender, { name: "Sprech-einfach", email: "noreply@leiser.ai" });
      assert.deepEqual(calls[1].body.to, [{ email: "info@leiser.ai" }]);
      assert.deepEqual(calls[1].body.replyTo, { email: "heinz@example.ch", name: "Heinz L." });
      assert.equal(calls[1].body.subject, "Neue Rückmeldung: 5 von 5 Sternen");
      assert.match(calls[1].body.textContent, /Bewertung: 5 von 5 Sternen/);
      assert.match(calls[1].body.textContent, /Anzeigename: Heinz L\./);
      assert.match(calls[1].body.textContent, /Rolle: Softwareentwickler/);
      assert.match(calls[1].body.textContent, /E-Mail: heinz@example\.ch/);
      assert.match(calls[1].body.textContent, /Veröffentlichung erlaubt: ja/);
      assert.match(calls[1].body.textContent, /Spart mir jeden Tag viel Tippen\.\nDanke!/);
    }
  );

  assert.equal(db.calls.length, 1);
  assert.match(db.calls[0].sql, /^INSERT INTO feedback/);
  assert.match(db.calls[0].sql, /published/);
  const [rating, text, displayName, role, email, publishConsent, createdAt] = db.calls[0].args;
  assert.equal(rating, 5);
  assert.equal(text, "Spart mir jeden Tag viel Tippen.\nDanke!");
  assert.equal(displayName, "Heinz L.");
  assert.equal(role, "Softwareentwickler");
  assert.equal(email, "heinz@example.ch");
  assert.equal(publishConsent, 1);
  assert.match(createdAt, /^\d{4}-\d{2}-\d{2}T/);
});

test("speichert Feedback ohne Rolle und ohne Veröffentlichungserlaubnis", async () => {
  const db = makeDb();
  await withMockFetch(
    async (url) => (url === TURNSTILE_URL ? turnstileOk() : brevoMailOk()),
    async (calls) => {
      const response = await worker.fetch(
        feedbackRequest(
          validFeedback({ role: undefined, publishConsent: false, displayName: "  Anna   M.  " })
        ),
        makeEnv({ DB: db })
      );
      assert.equal(response.status, 200);
      const mail = calls.find((call) => call.url === BREVO_EMAIL_URL);
      assert.match(mail.body.textContent, /Rolle: –/);
      assert.match(mail.body.textContent, /Veröffentlichung erlaubt: nein/);
    }
  );
  assert.equal(db.calls[0].args[2], "Anna M.");
  assert.equal(db.calls[0].args[3], "");
  assert.equal(db.calls[0].args[5], 0);
});

test("weist ungültige Feedback-Eingaben ab, ohne Turnstile oder D1 aufzurufen", async () => {
  const cases = [
    [{ rating: 0 }, "invalid_rating"],
    [{ rating: 6 }, "invalid_rating"],
    [{ rating: 2.5 }, "invalid_rating"],
    [{ rating: "fünf" }, "invalid_rating"],
    [{ rating: undefined }, "invalid_rating"],
    [{ text: "" }, "invalid_text"],
    [{ text: "ab" }, "invalid_text"],
    [{ text: "x".repeat(2001) }, "invalid_text"],
    [{ text: 123 }, "invalid_text"],
    [{ displayName: "" }, "invalid_display_name"],
    [{ displayName: "   " }, "invalid_display_name"],
    [{ displayName: "x".repeat(61) }, "invalid_display_name"],
    [{ displayName: "Heinz <b>" }, "invalid_display_name"],
    [{ displayName: undefined }, "invalid_display_name"],
    [{ role: "x".repeat(81) }, "invalid_role"],
    [{ role: "Rolle <script>" }, "invalid_role"],
    [{ email: "kein-at" }, "invalid_email"],
    [{ email: "" }, "invalid_email"],
    [{ publishConsent: "ja" }, "invalid_consent"],
    [{ publishConsent: 1 }, "invalid_consent"],
    [{ publishConsent: undefined }, "invalid_consent"],
  ];

  await withMockFetch(
    async () => turnstileOk(),
    async (calls) => {
      for (const [overrides, expectedError] of cases) {
        const db = makeDb();
        const response = await worker.fetch(
          feedbackRequest(validFeedback(overrides)),
          makeEnv({ DB: db })
        );
        assert.equal(response.status, 400, expectedError + " " + JSON.stringify(overrides));
        const data = await response.json();
        assert.equal(data.error, expectedError);
        assert.equal(db.calls.length, 0);
      }
      assert.equal(calls.length, 0);
    }
  );
});

test("Feedback-Honeypot liefert Erfolg ohne Turnstile und Speicherung", async () => {
  const db = makeDb();
  await withMockFetch(
    async () => turnstileOk(),
    async (calls) => {
      const response = await worker.fetch(
        feedbackRequest(validFeedback({ website: "https://spam.example" })),
        makeEnv({ DB: db })
      );
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.ok, true);
      assert.equal(calls.length, 0);
      assert.equal(db.calls.length, 0);
    }
  );
});

test("blockt fremde Herkunft und falsche Methoden bei Feedback", async () => {
  const db = makeDb();
  await withMockFetch(
    async () => turnstileOk(),
    async (calls) => {
      const blocked = await worker.fetch(
        feedbackRequest(validFeedback(), { Origin: "https://boese.example" }),
        makeEnv({ DB: db })
      );
      assert.equal(blocked.status, 403);
      assert.equal(blocked.headers.get("Access-Control-Allow-Origin"), null);

      const wrongMethod = await worker.fetch(
        new Request("https://sprech-api.leiser.ai/feedback", {
          method: "GET",
          headers: { Origin: ALLOWED_ORIGIN },
        }),
        makeEnv({ DB: db })
      );
      assert.equal(wrongMethod.status, 405);
      assert.equal(wrongMethod.headers.get("Allow"), "POST, OPTIONS");

      const wrongType = await worker.fetch(
        new Request("https://sprech-api.leiser.ai/feedback", {
          method: "POST",
          headers: { Origin: ALLOWED_ORIGIN, "Content-Type": "text/plain" },
          body: "hallo",
        }),
        makeEnv({ DB: db })
      );
      assert.equal(wrongType.status, 415);

      const brokenJson = await worker.fetch(
        new Request("https://sprech-api.leiser.ai/feedback", {
          method: "POST",
          headers: {
            Origin: ALLOWED_ORIGIN,
            "Content-Type": "application/json",
            "CF-Connecting-IP": "203.0.113.40",
          },
          body: "{kaputt",
        }),
        makeEnv({ DB: db })
      );
      assert.equal(brokenJson.status, 400);
      assert.equal((await brokenJson.json()).error, "invalid_json");

      const tooLarge = await worker.fetch(
        new Request("https://sprech-api.leiser.ai/feedback", {
          method: "POST",
          headers: {
            Origin: ALLOWED_ORIGIN,
            "Content-Type": "application/json",
            "CF-Connecting-IP": "203.0.113.41",
          },
          body: JSON.stringify({ text: "x".repeat(9000) }),
        }),
        makeEnv({ DB: db })
      );
      assert.equal(tooLarge.status, 413);

      assert.equal(calls.length, 0);
      assert.equal(db.calls.length, 0);
    }
  );
});

test("begrenzt Feedback-Anfragen pro IP mit eigenem Scope", async () => {
  let callsToLimiter = 0;
  const env = makeEnv({
    FEEDBACK_RATE_LIMITER: {
      limit: async ({ key }) => {
        callsToLimiter += 1;
        assert.match(key, /^feedback:203\.0\.113\./);
        return { success: callsToLimiter <= 2 };
      },
    },
  });

  await withMockFetch(
    async (url) => (url === TURNSTILE_URL ? turnstileOk() : brevoMailOk()),
    async (calls) => {
      const statuses = [];
      for (let i = 0; i < 3; i += 1) {
        const response = await worker.fetch(
          feedbackRequest(validFeedback(), { "CF-Connecting-IP": "203.0.113.77" }),
          env
        );
        statuses.push(response.status);
        if (response.status === 429) {
          assert.equal(response.headers.get("Retry-After"), "60");
          const data = await response.json();
          assert.equal(data.error, "rate_limited");
        }
      }
      assert.deepEqual(statuses, [200, 200, 429]);
      assert.equal(calls.length, 4);
    }
  );
});

test("weist Feedback mit fehlgeschlagener oder nicht erreichbarer Turnstile-Prüfung ab", async () => {
  const db = makeDb();

  await withMockFetch(
    async () => turnstileOk(),
    async (calls) => {
      const missing = await worker.fetch(
        feedbackRequest(validFeedback({ turnstileToken: "" })),
        makeEnv({ DB: db })
      );
      assert.equal(missing.status, 400);
      assert.equal((await missing.json()).error, "verification_failed");
      assert.equal(calls.length, 0);
      assert.equal(db.calls.length, 0);
    }
  );

  await withMockFetch(
    async () =>
      new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    async (calls) => {
      const failed = await worker.fetch(feedbackRequest(validFeedback()), makeEnv({ DB: db }));
      assert.equal(failed.status, 400);
      assert.equal((await failed.json()).error, "verification_failed");
      assert.equal(calls.length, 1);
      assert.equal(db.calls.length, 0);
    }
  );

  await withMockFetch(
    async () => {
      throw new Error("netzwerk weg");
    },
    async () => {
      const down = await worker.fetch(feedbackRequest(validFeedback()), makeEnv({ DB: db }));
      assert.equal(down.status, 502);
      assert.equal((await down.json()).error, "verification_unavailable");
      assert.equal(db.calls.length, 0);
    }
  );

  await withMockFetch(
    async () => new Response("kaputt", { status: 500 }),
    async () => {
      const broken = await worker.fetch(feedbackRequest(validFeedback()), makeEnv({ DB: db }));
      assert.equal(broken.status, 502);
      assert.equal((await broken.json()).error, "verification_unavailable");
      assert.equal(db.calls.length, 0);
    }
  );
});

test("meldet unvollständige Feedback-Konfiguration und D1-Fehler", async () => {
  await withMockFetch(
    async () => turnstileOk(),
    async (calls) => {
      const noSecret = await worker.fetch(
        feedbackRequest(validFeedback()),
        makeEnv({ TURNSTILE_SECRET: "" })
      );
      assert.equal(noSecret.status, 502);
      assert.equal((await noSecret.json()).error, "configuration_error");

      const noDb = await worker.fetch(
        feedbackRequest(validFeedback()),
        makeEnv({ DB: undefined })
      );
      assert.equal(noDb.status, 502);
      assert.equal((await noDb.json()).error, "configuration_error");
      assert.equal(calls.length, 0);
    }
  );

  await withMockFetch(
    async (url) => (url === TURNSTILE_URL ? turnstileOk() : brevoMailOk()),
    async (calls) => {
      const response = await worker.fetch(
        feedbackRequest(validFeedback()),
        makeEnv({ DB: makeDb({ failInsert: true }) })
      );
      assert.equal(response.status, 502);
      assert.equal((await response.json()).error, "storage_error");
      assert.equal(calls.length, 1);
    }
  );
});

test("Feedback bleibt erfolgreich, wenn die Brevo-Benachrichtigung scheitert", async () => {
  const db = makeDb();
  await withMockFetch(
    async (url) => {
      if (url === TURNSTILE_URL) {
        return turnstileOk();
      }
      return new Response("{}", { status: 500 });
    },
    async (calls) => {
      const response = await worker.fetch(feedbackRequest(validFeedback()), makeEnv({ DB: db }));
      assert.equal(response.status, 200);
      assert.equal((await response.json()).ok, true);
      assert.equal(calls.length, 2);
    }
  );
  assert.equal(db.calls.length, 1);

  const dbNoKey = makeDb();
  await withMockFetch(
    async () => turnstileOk(),
    async (calls) => {
      const response = await worker.fetch(
        feedbackRequest(validFeedback()),
        makeEnv({ DB: dbNoKey, BREVO_API_KEY: "" })
      );
      assert.equal(response.status, 200);
      assert.equal(calls.length, 1);
    }
  );
  assert.equal(dbNoKey.calls.length, 1);
});

test("liefert nur freigegebene Testimonials mit Durchschnittsnote", async () => {
  const db = makeDb({
    results: [
      {
        display_name: "Anna M.",
        role: "Ärztin",
        rating: 5,
        text: "Spart mir viel Zeit.",
        email: "geheim@example.ch",
        published: 1,
      },
      { display_name: "Beat", role: "", rating: 4, text: "Sehr praktisch.", email: "beat@example.ch" },
      { display_name: "Ungültig", role: "", rating: 9, text: "Gehört nicht hierher." },
      { display_name: "", role: "", rating: 5, text: "Ohne Namen." },
      { display_name: "Leer", role: "", rating: 5, text: "   " },
      null,
    ],
  });

  const response = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/testimonials", {
      method: "GET",
      headers: { Origin: ALLOWED_ORIGIN },
    }),
    makeEnv({ DB: db })
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);
  assert.equal(response.headers.get("Access-Control-Allow-Methods"), "GET, OPTIONS");
  const raw = await response.text();
  assert.equal(raw.includes("geheim@example.ch"), false);
  assert.equal(raw.includes("Ungültig"), false);
  const data = JSON.parse(raw);
  assert.equal(data.ok, true);
  assert.equal(data.count, 2);
  assert.equal(data.average, 4.5);
  assert.deepEqual(data.testimonials, [
    { displayName: "Anna M.", role: "Ärztin", rating: 5, text: "Spart mir viel Zeit." },
    { displayName: "Beat", role: "", rating: 4, text: "Sehr praktisch." },
  ]);

  assert.equal(db.calls.length, 1);
  assert.match(db.calls[0].sql, /published = 1/);
  assert.match(db.calls[0].sql, /LIMIT \?/);
  assert.deepEqual(db.calls[0].args, [50]);
});

test("rundet die Testimonial-Durchschnittsnote auf eine Dezimalstelle", async () => {
  const db = makeDb({
    results: [
      { display_name: "A", role: "", rating: 5, text: "Gut." },
      { display_name: "B", role: "", rating: 4, text: "Gut." },
      { display_name: "C", role: "", rating: 4, text: "Gut." },
    ],
  });
  const response = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/testimonials", { method: "GET" }),
    makeEnv({ DB: db })
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
  const data = await response.json();
  assert.equal(data.average, 4.3);
  assert.equal(data.count, 3);
});

test("liefert leere Testimonials und behandelt Fehler sowie Herkunft", async () => {
  const empty = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/testimonials", { method: "GET" }),
    makeEnv({ DB: makeDb({ results: [] }) })
  );
  assert.equal(empty.status, 200);
  const emptyData = await empty.json();
  assert.equal(emptyData.count, 0);
  assert.equal(emptyData.average, null);
  assert.deepEqual(emptyData.testimonials, []);

  const foreign = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/testimonials", {
      method: "GET",
      headers: { Origin: "https://boese.example" },
    }),
    makeEnv()
  );
  assert.equal(foreign.status, 403);
  assert.equal(foreign.headers.get("Access-Control-Allow-Origin"), null);

  const noDb = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/testimonials", { method: "GET" }),
    makeEnv({ DB: undefined })
  );
  assert.equal(noDb.status, 502);
  assert.equal((await noDb.json()).error, "configuration_error");

  const brokenDb = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/testimonials", { method: "GET" }),
    makeEnv({ DB: makeDb({ failSelect: true }) })
  );
  assert.equal(brokenDb.status, 502);
  assert.equal((await brokenDb.json()).error, "storage_error");

  const wrongMethod = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/testimonials", {
      method: "POST",
      headers: { Origin: ALLOWED_ORIGIN },
    }),
    makeEnv()
  );
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get("Allow"), "GET, HEAD, OPTIONS");
  assert.equal(wrongMethod.headers.get("Access-Control-Allow-Methods"), "GET, OPTIONS");
});

test("liefert den öffentlichen Turnstile-Sitekey über /config", async () => {
  const response = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/config", {
      method: "GET",
      headers: { Origin: ALLOWED_ORIGIN },
    }),
    makeEnv()
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), ALLOWED_ORIGIN);
  assert.equal(response.headers.get("Access-Control-Allow-Methods"), "GET, OPTIONS");
  const data = await response.json();
  assert.deepEqual(data, { ok: true, turnstileSiteKey: "test-site-key" });

  const emptyKey = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/config", { method: "GET" }),
    makeEnv({ TURNSTILE_SITE_KEY: "" })
  );
  assert.equal(emptyKey.status, 200);
  assert.deepEqual(await emptyKey.json(), { ok: true, turnstileSiteKey: "" });

  const foreign = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/config", {
      method: "GET",
      headers: { Origin: "https://boese.example" },
    }),
    makeEnv()
  );
  assert.equal(foreign.status, 403);

  const wrongMethod = await worker.fetch(
    new Request("https://sprech-api.leiser.ai/config", { method: "POST" }),
    makeEnv()
  );
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get("Allow"), "GET, HEAD, OPTIONS");
});
