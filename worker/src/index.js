const BREVO_DOI_URL = "https://api.brevo.com/v3/contacts/doubleOptInConfirmation";
const BREVO_EMAIL_URL = "https://api.brevo.com/v3/smtp/email";
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const DEFAULT_ALLOWED_ORIGINS = "https://heinz-leiser-ai.github.io";
const DEFAULT_CONFIRM_URL =
  "https://heinz-leiser-ai.github.io/Sprech-einfach-website/newsletter-bestaetigt.html";
const DEFAULT_FIRSTNAME_ATTRIBUTE = "VORNAME";
const DEFAULT_LIST_ID = 16;
const DEFAULT_TEMPLATE_ID = 19;
const DEFAULT_FEEDBACK_NOTIFY_TO = "info@leiser.ai";
const DEFAULT_FEEDBACK_FROM_EMAIL = "noreply@leiser.ai";
const DEFAULT_FEEDBACK_FROM_NAME = "Sprech-einfach";

const MAX_BODY_CHARS = 4096;
const MAX_FEEDBACK_BODY_CHARS = 8192;
const FIRSTNAME_MAX_LENGTH = 60;
const EMAIL_MAX_LENGTH = 254;
const FEEDBACK_TEXT_MIN_LENGTH = 3;
const FEEDBACK_TEXT_MAX_LENGTH = 2000;
const FEEDBACK_NAME_MAX_LENGTH = 60;
const FEEDBACK_ROLE_MAX_LENGTH = 80;
const FEEDBACK_LIST_LIMIT = 50;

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
const FEEDBACK_SUCCESS_MESSAGE =
  "Danke für deine Rückmeldung! Wir lesen sie persönlich. Wenn du der Veröffentlichung zugestimmt hast, erscheint sie nach unserer Prüfung auf dieser Seite.";
const FEEDBACK_RATE_LIMIT_MESSAGE =
  "Zu viele Rückmeldungen in kurzer Zeit. Bitte warte eine Minute und versuche es dann noch einmal.";
const FEEDBACK_UNAVAILABLE_MESSAGE =
  "Das Rückmeldeformular ist gerade nicht verfügbar. Bitte versuche es in ein paar Minuten noch einmal.";
const FEEDBACK_UPSTREAM_ERROR_MESSAGE =
  "Die Rückmeldung konnte gerade nicht gespeichert werden. Bitte versuche es in ein paar Minuten noch einmal.";
const FEEDBACK_VERIFICATION_MESSAGE =
  "Die Spam-Prüfung hat nicht geklappt. Bitte lade die Seite neu und versuche es noch einmal.";

const BASE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

function jsonResponse(body, status, origin, extraHeaders = {}, methods = "POST, OPTIONS") {
  const headers = {
    ...BASE_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders,
  };
  if (origin) {
    Object.assign(headers, corsHeaders(origin, methods));
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function errorResponse(status, error, message, origin, extraHeaders = {}, methods = "POST, OPTIONS") {
  return jsonResponse({ ok: false, error, message }, status, origin, extraHeaders, methods);
}

function corsHeaders(origin, methods = "POST, OPTIONS") {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": methods,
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

function normalizeShortText(value, maxLength, optional = false) {
  if (value === undefined || value === null) {
    return optional ? { ok: true, value: "" } : { ok: false, value: "" };
  }
  if (typeof value !== "string") {
    return { ok: false, value: "" };
  }
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (cleaned === "") {
    return optional ? { ok: true, value: "" } : { ok: false, value: "" };
  }
  if (cleaned.length > maxLength) {
    return { ok: false, value: "" };
  }
  if (/[\u0000-\u001f\u007f<>]/.test(cleaned)) {
    return { ok: false, value: "" };
  }
  return { ok: true, value: cleaned };
}

function normalizeFeedbackText(value) {
  if (typeof value !== "string") {
    return { ok: false, value: "" };
  }
  const cleaned = value.replace(/\r\n/g, "\n").trim();
  if (cleaned.length < FEEDBACK_TEXT_MIN_LENGTH || cleaned.length > FEEDBACK_TEXT_MAX_LENGTH) {
    return { ok: false, value: "" };
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(cleaned)) {
    return { ok: false, value: "" };
  }
  return { ok: true, value: cleaned };
}

function normalizeRating(value) {
  const rating = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return null;
  }
  return rating;
}

function positiveInteger(value, fallback) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  const parsed = Number.parseInt(String(value), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function clientKey(request, scope) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  return scope + ":" + ip;
}

async function isRateLimitAllowed(env, bindingName, key, now = Date.now()) {
  const limiter = env[bindingName];
  if (limiter && typeof limiter.limit === "function") {
    try {
      const result = await limiter.limit({ key });
      if (result && typeof result.success === "boolean") {
        return result.success;
      }
    } catch {
      // Auf den lokalen Fallback wechseln, statt die Anfrage zu blockieren.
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

function handlePreflight(request, env, methods = "POST, OPTIONS") {
  const origin = getOrigin(request, env);
  if (!origin) {
    return errorResponse(403, "origin_not_allowed", "Diese Herkunft ist nicht erlaubt.", null);
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...BASE_HEADERS,
      ...corsHeaders(origin, methods),
    },
  });
}

function resolveReadOrigin(request, env) {
  const originHeader = (request.headers.get("Origin") || "").trim();
  if (!originHeader) {
    return { allowed: true, origin: null };
  }
  const origin = getOrigin(request, env);
  if (!origin) {
    return { allowed: false, origin: null };
  }
  return { allowed: true, origin };
}

async function handleNewsletter(request, env, fetchImpl) {
  const origin = getOrigin(request, env);
  if (!origin) {
    return errorResponse(403, "origin_not_allowed", "Diese Herkunft ist nicht erlaubt.", null);
  }

  const allowed = await isRateLimitAllowed(
    env,
    "NEWSLETTER_RATE_LIMITER",
    clientKey(request, "newsletter")
  );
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

async function verifyTurnstile(token, secret, remoteIp, fetchImpl) {
  if (typeof token !== "string" || token.trim() === "" || token.length > 2048) {
    return { ok: false, unavailable: false };
  }
  const form = new URLSearchParams();
  form.set("secret", secret);
  form.set("response", token.trim());
  if (remoteIp && remoteIp !== "unknown") {
    form.set("remoteip", remoteIp);
  }

  let response;
  try {
    response = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: form.toString(),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return { ok: false, unavailable: true };
  }
  if (!response.ok) {
    return { ok: false, unavailable: true };
  }
  try {
    const data = await response.json();
    return { ok: Boolean(data && data.success === true), unavailable: false };
  } catch {
    return { ok: false, unavailable: true };
  }
}

function buildFeedbackNotificationText(feedback) {
  return [
    "Neue Rückmeldung über die Website",
    "",
    "Bewertung: " + feedback.rating + " von 5 Sternen",
    "Anzeigename: " + feedback.displayName,
    "Rolle: " + (feedback.role || "–"),
    "E-Mail: " + feedback.email,
    "Veröffentlichung erlaubt: " + (feedback.publishConsent ? "ja" : "nein"),
    "",
    "Rückmeldung:",
    feedback.text,
  ].join("\n");
}

async function handleFeedback(request, env, fetchImpl) {
  const origin = getOrigin(request, env);
  if (!origin) {
    return errorResponse(403, "origin_not_allowed", "Diese Herkunft ist nicht erlaubt.", null);
  }

  const allowed = await isRateLimitAllowed(
    env,
    "FEEDBACK_RATE_LIMITER",
    clientKey(request, "feedback")
  );
  if (!allowed) {
    return errorResponse(429, "rate_limited", FEEDBACK_RATE_LIMIT_MESSAGE, origin, {
      "Retry-After": "60",
    });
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
  if (Number.isInteger(declaredLength) && declaredLength > MAX_FEEDBACK_BODY_CHARS) {
    return errorResponse(413, "payload_too_large", "Die Anfrage ist zu gross.", origin);
  }

  const rawBody = await request.text();
  if (rawBody.length > MAX_FEEDBACK_BODY_CHARS) {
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

  // Honeypot: Bots bekommen ein Erfolgserlebnis, ohne dass etwas gespeichert wird.
  if (typeof payload.website === "string" && payload.website.trim() !== "") {
    return jsonResponse({ ok: true, message: FEEDBACK_SUCCESS_MESSAGE }, 200, origin);
  }

  const rating = normalizeRating(payload.rating);
  if (rating === null) {
    return errorResponse(
      400,
      "invalid_rating",
      "Bitte wähle eine Bewertung zwischen 1 und 5 Sternen.",
      origin
    );
  }

  const text = normalizeFeedbackText(payload.text);
  if (!text.ok) {
    return errorResponse(
      400,
      "invalid_text",
      "Bitte schreibe eine Rückmeldung mit 3 bis 2000 Zeichen.",
      origin
    );
  }

  const displayName = normalizeShortText(payload.displayName, FEEDBACK_NAME_MAX_LENGTH);
  if (!displayName.ok) {
    return errorResponse(
      400,
      "invalid_display_name",
      "Bitte gib einen Anzeigenamen an (maximal 60 Zeichen).",
      origin
    );
  }

  const role = normalizeShortText(payload.role, FEEDBACK_ROLE_MAX_LENGTH, true);
  if (!role.ok) {
    return errorResponse(
      400,
      "invalid_role",
      "Die Rolle ist zu lang oder enthält ungültige Zeichen (maximal 80 Zeichen).",
      origin
    );
  }

  const email = normalizeEmail(payload.email);
  if (!email) {
    return errorResponse(
      400,
      "invalid_email",
      "Bitte gib eine gültige E-Mail-Adresse für Rückfragen ein.",
      origin
    );
  }

  if (typeof payload.publishConsent !== "boolean") {
    return errorResponse(
      400,
      "invalid_consent",
      "Das Veröffentlichungs-Häkchen konnte nicht gelesen werden.",
      origin
    );
  }
  const publishConsent = payload.publishConsent;

  const turnstileSecret =
    typeof env.TURNSTILE_SECRET === "string" ? env.TURNSTILE_SECRET.trim() : "";
  const db = env.DB;
  if (!turnstileSecret || !db || typeof db.prepare !== "function") {
    console.error("Feedback-Konfiguration unvollständig (TURNSTILE_SECRET oder D1-Bindung DB).");
    return errorResponse(502, "configuration_error", FEEDBACK_UNAVAILABLE_MESSAGE, origin);
  }

  const verification = await verifyTurnstile(
    payload.turnstileToken,
    turnstileSecret,
    request.headers.get("CF-Connecting-IP") || "",
    fetchImpl
  );
  if (verification.unavailable) {
    return errorResponse(502, "verification_unavailable", FEEDBACK_UNAVAILABLE_MESSAGE, origin);
  }
  if (!verification.ok) {
    return errorResponse(400, "verification_failed", FEEDBACK_VERIFICATION_MESSAGE, origin);
  }

  const createdAt = new Date().toISOString();
  try {
    const result = await db
      .prepare(
        "INSERT INTO feedback (rating, text, display_name, role, email, publish_consent, published, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)"
      )
      .bind(
        rating,
        text.value,
        displayName.value,
        role.value,
        email,
        publishConsent ? 1 : 0,
        createdAt
      )
      .run();
    if (result && result.success === false) {
      throw new Error("D1 insert failed");
    }
  } catch {
    console.error("Feedback konnte nicht in D1 gespeichert werden.");
    return errorResponse(502, "storage_error", FEEDBACK_UPSTREAM_ERROR_MESSAGE, origin);
  }

  const apiKey = typeof env.BREVO_API_KEY === "string" ? env.BREVO_API_KEY.trim() : "";
  if (apiKey) {
    const notifyTo =
      typeof env.FEEDBACK_NOTIFY_TO === "string" && env.FEEDBACK_NOTIFY_TO.trim() !== ""
        ? env.FEEDBACK_NOTIFY_TO.trim()
        : DEFAULT_FEEDBACK_NOTIFY_TO;
    try {
      const mailResponse = await fetchImpl(BREVO_EMAIL_URL, {
        method: "POST",
        headers: {
          "api-key": apiKey,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          sender: { name: DEFAULT_FEEDBACK_FROM_NAME, email: DEFAULT_FEEDBACK_FROM_EMAIL },
          to: [{ email: notifyTo }],
          replyTo: { email, name: displayName.value },
          subject: "Neue Rückmeldung: " + rating + " von 5 Sternen",
          textContent: buildFeedbackNotificationText({
            rating,
            displayName: displayName.value,
            role: role.value,
            email,
            publishConsent,
            text: text.value,
          }),
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!mailResponse.ok) {
        console.warn("Feedback-Benachrichtigung abgelehnt:", mailResponse.status);
      }
    } catch {
      console.warn("Feedback-Benachrichtigung fehlgeschlagen (Netzwerk oder Zeitüberschreitung).");
    }
  } else {
    console.warn("BREVO_API_KEY fehlt; Feedback-Benachrichtigung übersprungen.");
  }

  return jsonResponse({ ok: true, message: FEEDBACK_SUCCESS_MESSAGE }, 200, origin);
}

async function handleTestimonials(request, env) {
  const { allowed, origin } = resolveReadOrigin(request, env);
  if (!allowed) {
    return errorResponse(
      403,
      "origin_not_allowed",
      "Diese Herkunft ist nicht erlaubt.",
      null,
      {},
      "GET, OPTIONS"
    );
  }

  const db = env.DB;
  if (!db || typeof db.prepare !== "function") {
    console.error("D1-Bindung DB fehlt für Testimonials.");
    return errorResponse(
      502,
      "configuration_error",
      FEEDBACK_UNAVAILABLE_MESSAGE,
      origin,
      {},
      "GET, OPTIONS"
    );
  }

  let result;
  try {
    result = await db
      .prepare(
        "SELECT display_name, role, rating, text FROM feedback WHERE published = 1 ORDER BY created_at DESC, id DESC LIMIT ?"
      )
      .bind(FEEDBACK_LIST_LIMIT)
      .all();
  } catch {
    console.error("Testimonials-Abfrage in D1 fehlgeschlagen.");
    return errorResponse(
      502,
      "storage_error",
      "Die Rückmeldungen konnten gerade nicht geladen werden.",
      origin,
      {},
      "GET, OPTIONS"
    );
  }

  const rows = result && Array.isArray(result.results) ? result.results : [];
  const testimonials = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") {
      continue;
    }
    const rating = normalizeRating(row.rating);
    const text = typeof row.text === "string" ? row.text.trim() : "";
    const displayName = typeof row.display_name === "string" ? row.display_name.trim() : "";
    const role = typeof row.role === "string" ? row.role.trim() : "";
    if (rating === null || text === "" || displayName === "") {
      continue;
    }
    testimonials.push({ displayName, role, rating, text });
  }

  const count = testimonials.length;
  const average =
    count > 0
      ? Math.round((testimonials.reduce((sum, item) => sum + item.rating, 0) / count) * 10) / 10
      : null;

  return jsonResponse({ ok: true, count, average, testimonials }, 200, origin, {}, "GET, OPTIONS");
}

function handleConfig(request, env) {
  const { allowed, origin } = resolveReadOrigin(request, env);
  if (!allowed) {
    return errorResponse(
      403,
      "origin_not_allowed",
      "Diese Herkunft ist nicht erlaubt.",
      null,
      {},
      "GET, OPTIONS"
    );
  }
  const siteKey = typeof env.TURNSTILE_SITE_KEY === "string" ? env.TURNSTILE_SITE_KEY.trim() : "";
  return jsonResponse({ ok: true, turnstileSiteKey: siteKey }, 200, origin, {}, "GET, OPTIONS");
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

    if (url.pathname === "/feedback") {
      if (request.method === "OPTIONS") {
        return handlePreflight(request, env, "POST, OPTIONS");
      }
      if (request.method !== "POST") {
        return errorResponse(
          405,
          "method_not_allowed",
          "Methode nicht erlaubt.",
          getOrigin(request, env),
          { Allow: "POST, OPTIONS" }
        );
      }
      return handleFeedback(request, env, (url, init) => fetch(url, init));
    }

    if (url.pathname === "/testimonials") {
      if (request.method === "OPTIONS") {
        return handlePreflight(request, env, "GET, OPTIONS");
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(
          405,
          "method_not_allowed",
          "Methode nicht erlaubt.",
          getOrigin(request, env),
          { Allow: "GET, HEAD, OPTIONS" },
          "GET, OPTIONS"
        );
      }
      return handleTestimonials(request, env);
    }

    if (url.pathname === "/config") {
      if (request.method === "OPTIONS") {
        return handlePreflight(request, env, "GET, OPTIONS");
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(
          405,
          "method_not_allowed",
          "Methode nicht erlaubt.",
          getOrigin(request, env),
          { Allow: "GET, HEAD, OPTIONS" },
          "GET, OPTIONS"
        );
      }
      return handleConfig(request, env);
    }

    return errorResponse(404, "not_found", "Nicht gefunden.", null);
  },
};
