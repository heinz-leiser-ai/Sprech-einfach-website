const BREVO_DOI_URL = "https://api.brevo.com/v3/contacts/doubleOptInConfirmation";
const DEFAULT_ALLOWED_ORIGINS = "https://heinz-leiser-ai.github.io";
const DEFAULT_CONFIRM_URL =
  "https://heinz-leiser-ai.github.io/Sprech-einfach-website/newsletter-bestaetigt.html";
const DEFAULT_FIRSTNAME_ATTRIBUTE = "VORNAME";
const DEFAULT_LIST_ID = 16;
const DEFAULT_TEMPLATE_ID = 19;

const MAX_BODY_CHARS = 4096;
const FIRSTNAME_MAX_LENGTH = 60;
const EMAIL_MAX_LENGTH = 254;

// Fallback, falls das Rate-Limiting-Binding lokal oder bei einem Fehler nicht greift.
const FALLBACK_LIMIT = 5;
const FALLBACK_WINDOW_MS = 60_000;
const fallbackHits = new Map();

const SUCCESS_MESSAGE =
  "Fast geschafft! Wir haben dir eine Bestätigungsmail geschickt. Klicke auf den Link in der E-Mail, um deine Anmeldung abzuschliessen.";
const UPSTREAM_ERROR_MESSAGE =
  "Der Anmeldedienst ist gerade nicht erreichbar. Bitte versuche es in ein paar Minuten noch einmal.";
const RATE_LIMIT_MESSAGE =
  "Zu viele Anmeldeversuche in kurzer Zeit. Bitte warte eine Minute und versuche es dann noch einmal.";

const BASE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

function jsonResponse(body, status, origin, extraHeaders = {}) {
  const headers = {
    ...BASE_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders,
  };
  if (origin) {
    Object.assign(headers, corsHeaders(origin));
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function errorResponse(status, error, message, origin, extraHeaders = {}) {
  return jsonResponse({ ok: false, error, message }, status, origin, extraHeaders);
}

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function getAllowedOrigins(env) {
  const raw =
    typeof env.ALLOWED_ORIGINS === "string" && env.ALLOWED_ORIGINS.trim() !== ""
      ? env.ALLOWED_ORIGINS
      : DEFAULT_ALLOWED_ORIGINS;
  return new Set(
    raw
      .split(",")
      .map((origin) => origin.trim().replace(/\/+$/, ""))
      .filter((origin) => origin !== "")
  );
}

function getOrigin(request, env) {
  const origin = (request.headers.get("Origin") || "").trim().replace(/\/+$/, "");
  if (!origin) {
    return null;
  }
  return getAllowedOrigins(env).has(origin) ? origin : null;
}

function normalizeEmail(value) {
  if (typeof value !== "string") {
    return null;
  }
  const email = value.trim();
  if (email.length === 0 || email.length > EMAIL_MAX_LENGTH || /\s/.test(email)) {
    return null;
  }
  const at = email.indexOf("@");
  if (at <= 0 || at !== email.lastIndexOf("@")) {
    return null;
  }
  const local = email.slice(0, at);
  const domain = email.slice(at + 1).toLowerCase();
  if (local.length > 64 || domain.length === 0 || domain.length > 253) {
    return null;
  }
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local)) {
    return null;
  }
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) {
    return null;
  }
  const labels = domain.split(".");
  if (labels.length < 2) {
    return null;
  }
  if (!labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    return null;
  }
  const tld = labels[labels.length - 1];
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(tld)) {
    return null;
  }
  return local + "@" + domain;
}

function normalizeFirstName(value) {
  if (value === undefined || value === null) {
    return { ok: true, value: "" };
  }
  if (typeof value !== "string") {
    return { ok: false, value: "" };
  }
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (cleaned.length > FIRSTNAME_MAX_LENGTH) {
    return { ok: false, value: "" };
  }
  if (/[\u0000-\u001f\u007f<>]/.test(cleaned)) {
    return { ok: false, value: "" };
  }
  return { ok: true, value: cleaned };
}

function positiveInteger(value, fallback) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  const parsed = Number.parseInt(String(value), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function clientKey(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  return "newsletter:" + ip;
}

async function isRateLimitAllowed(env, key, now = Date.now()) {
  const limiter = env.NEWSLETTER_RATE_LIMITER;
  if (limiter && typeof limiter.limit === "function") {
    try {
      const result = await limiter.limit({ key });
      if (result && typeof result.success === "boolean") {
        return result.success;
      }
    } catch {
      // Auf den lokalen Fallback wechseln, statt die Anmeldung zu blockieren.
    }
  }
  return fallbackRateLimit(key, now);
}

function fallbackRateLimit(key, now) {
  const cutoff = now - FALLBACK_WINDOW_MS;
  const recent = (fallbackHits.get(key) || []).filter((stamp) => stamp > cutoff);
  if (recent.length >= FALLBACK_LIMIT) {
    fallbackHits.set(key, recent);
    return false;
  }
  recent.push(now);
  fallbackHits.set(key, recent);
  if (fallbackHits.size > 5000) {
    const oldest = fallbackHits.keys().next().value;
    if (oldest !== undefined) {
      fallbackHits.delete(oldest);
    }
  }
  return true;
}

function handlePreflight(request, env) {
  const origin = getOrigin(request, env);
  if (!origin) {
    return errorResponse(403, "origin_not_allowed", "Diese Herkunft ist nicht erlaubt.", null);
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...BASE_HEADERS,
      ...corsHeaders(origin),
    },
  });
}

async function handleNewsletter(request, env, fetchImpl) {
  const origin = getOrigin(request, env);
  if (!origin) {
    return errorResponse(403, "origin_not_allowed", "Diese Herkunft ist nicht erlaubt.", null);
  }

  const allowed = await isRateLimitAllowed(env, clientKey(request));
  if (!allowed) {
    return errorResponse(429, "rate_limited", RATE_LIMIT_MESSAGE, origin, { "Retry-After": "60" });
  }

  const contentType = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return errorResponse(
      415,
      "unsupported_media_type",
      "Die Anfrage muss als JSON gesendet werden.",
      origin
    );
  }

  const declaredLength = Number.parseInt(request.headers.get("Content-Length") || "", 10);
  if (Number.isInteger(declaredLength) && declaredLength > MAX_BODY_CHARS) {
    return errorResponse(413, "payload_too_large", "Die Anfrage ist zu gross.", origin);
  }

  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_CHARS) {
    return errorResponse(413, "payload_too_large", "Die Anfrage ist zu gross.", origin);
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return errorResponse(400, "invalid_json", "Die Anfrage konnte nicht gelesen werden.", origin);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return errorResponse(400, "invalid_json", "Die Anfrage konnte nicht gelesen werden.", origin);
  }

  // Honeypot: Bots bekommen ein Erfolgserlebnis, ohne dass Brevo aufgerufen wird.
  if (typeof payload.website === "string" && payload.website.trim() !== "") {
    return jsonResponse({ ok: true, message: SUCCESS_MESSAGE }, 200, origin);
  }

  const email = normalizeEmail(payload.email);
  if (!email) {
    return errorResponse(400, "invalid_email", "Bitte gib eine gültige E-Mail-Adresse ein.", origin);
  }

  const firstName = normalizeFirstName(payload.firstName);
  if (!firstName.ok) {
    return errorResponse(
      400,
      "invalid_first_name",
      "Der Vorname ist zu lang oder enthält ungültige Zeichen (maximal 60 Zeichen).",
      origin
    );
  }

  if (payload.consent !== true) {
    return errorResponse(
      400,
      "consent_required",
      "Bitte bestätige das Häkchen für Updates und neue Tools von LEISER AI.",
      origin
    );
  }

  const apiKey = typeof env.BREVO_API_KEY === "string" ? env.BREVO_API_KEY.trim() : "";
  const listId = positiveInteger(env.BREVO_LIST_ID, DEFAULT_LIST_ID);
  const templateId = positiveInteger(env.BREVO_TEMPLATE_ID, DEFAULT_TEMPLATE_ID);
  const confirmUrl =
    typeof env.CONFIRM_URL === "string" && env.CONFIRM_URL.trim() !== ""
      ? env.CONFIRM_URL.trim()
      : DEFAULT_CONFIRM_URL;
  const firstNameAttribute =
    typeof env.BREVO_FIRSTNAME_ATTRIBUTE === "string" && env.BREVO_FIRSTNAME_ATTRIBUTE.trim() !== ""
      ? env.BREVO_FIRSTNAME_ATTRIBUTE.trim()
      : DEFAULT_FIRSTNAME_ATTRIBUTE;

  if (!apiKey || !listId || !templateId) {
    console.error("Newsletter-Konfiguration unvollständig (BREVO_API_KEY, Listen- oder Template-ID).");
    return errorResponse(502, "configuration_error", UPSTREAM_ERROR_MESSAGE, origin);
  }

  const brevoPayload = {
    email,
    includeListIds: [listId],
    templateId,
    redirectionUrl: confirmUrl,
  };
  if (firstName.value !== "") {
    brevoPayload.attributes = { [firstNameAttribute]: firstName.value };
  }

  let upstream;
  try {
    upstream = await fetchImpl(BREVO_DOI_URL, {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(brevoPayload),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    console.warn("Brevo-DOI-Anfrage fehlgeschlagen (Netzwerk oder Zeitüberschreitung).");
    return errorResponse(502, "upstream_unavailable", UPSTREAM_ERROR_MESSAGE, origin);
  }

  if (upstream.status === 201 || upstream.status === 204) {
    return jsonResponse({ ok: true, message: SUCCESS_MESSAGE }, 200, origin);
  }

  let brevoCode = "";
  try {
    const brevoBody = await upstream.json();
    if (brevoBody && typeof brevoBody.code === "string") {
      brevoCode = brevoBody.code;
    }
  } catch {
    brevoCode = "";
  }

  // Bereits eingetragen oder gerade erst angefragt: neutral als Erfolg behandeln,
  // damit die Antwort nicht verrät, ob eine Adresse schon in der Liste ist.
  if (brevoCode === "duplicate_parameter" || brevoCode === "duplicate_request") {
    return jsonResponse({ ok: true, message: SUCCESS_MESSAGE }, 200, origin);
  }

  if (upstream.status === 429) {
    return errorResponse(429, "rate_limited", RATE_LIMIT_MESSAGE, origin, { "Retry-After": "60" });
  }

  console.warn("Brevo-DOI abgelehnt:", upstream.status, brevoCode || "unbekannter_code");

  if (upstream.status === 400) {
    return errorResponse(
      400,
      "invalid_input",
      "Bitte prüfe deine Eingaben und versuche es noch einmal.",
      origin
    );
  }

  return errorResponse(502, "upstream_error", UPSTREAM_ERROR_MESSAGE, origin);
}

export default {
  async fetch(request, env = {}) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Methode nicht erlaubt.", null, {
          Allow: "GET, HEAD",
        });
      }
      return jsonResponse({ ok: true, service: "sprech-einfach-api" }, 200, null);
    }

    if (url.pathname === "/newsletter") {
      if (request.method === "OPTIONS") {
        return handlePreflight(request, env);
      }
      if (request.method !== "POST") {
        return errorResponse(405, "method_not_allowed", "Methode nicht erlaubt.", getOrigin(request, env), {
          Allow: "POST, OPTIONS",
        });
      }
      return handleNewsletter(request, env, (url, init) => fetch(url, init));
    }

    return errorResponse(404, "not_found", "Nicht gefunden.", null);
  },
};
