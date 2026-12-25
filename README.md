# Sprech-einfach – Website

Statische Landing Page für **Sprech-einfach** (lokales Diktat für macOS, Windows und Linux) mit
Direkt-Downloads für alle drei Betriebssysteme, Newsletter-Anmeldung (freiwillig, Double-Opt-In über
Brevo), Rückmeldeformular mit kuratierten Testimonials und einem Überblick über weitere
LEISER-AI-Produkte.

- Live: https://heinz-leiser-ai.github.io/Sprech-einfach-website/
- Gehostet über GitHub Pages aus dem Branch `main` (Root).
- Keine Build-Tools für die Website, keine externen Ressourcen ausser der cookielosen Umami-Statistik
  auf `stats.leiser.ai` und Cloudflare Turnstile (wird nur für das Rückmeldeformular geladen, sobald
  der Feedback-Abschnitt in Sichtweite scrollt).
- Die Download-Links zeigen auf die Release-Assets dieses Repositorys (`releases/download/v0.2.0/...`).

## Aufbau

```
index.html                  Landing Page (Produkt, Funktionen, Ansichten, Rückmeldungen, Downloads, Hinweise, FAQ, Newsletter, LEISER AI)
newsletter-bestaetigt.html  Zielseite nach der DOI-Bestätigung (Brevo redirectionUrl)
datenschutz.html            Datenschutzerklärung für Website und App (verlinkt aus Footer und DOI-Mail)
assets/styles.css           Panzer-Glas-Theme (Farben und Formen aus der App)
assets/app.js               Plattform-Erkennung, SHA-256 kopieren, Galerie-Lightbox, Newsletter, Testimonials, Rückmeldeformular
assets/img/                 App-Icon und Screenshots der Oberfläche (WebP)
worker/                     Cloudflare Worker für `sprech-api.leiser.ai` (Newsletter, Feedback, Testimonials, Config)
worker/src/index.js         Validierung, Origin-Schutz, Rate Limiting, Brevo, Turnstile, D1
worker/migrations/          D1-Migration für die Tabelle `feedback`
worker/wrangler.toml        Worker-Konfiguration inkl. Custom Domain, D1-Binding, Variablen und Rate-Limit-Bindings
worker/test/                Unit-Tests des Workers (`npm test`, Node 22+)
.nojekyll                   verhindert die Jekyll-Verarbeitung auf GitHub Pages
```

## Newsletter

- Drei Einstiege, ein Endpunkt:
  - kompaktes Formular im Hero direkt unter den Download-Buttons (`#newsletter-hero-form`),
  - grosses Formular am Seitenende (`#newsletter`, E-Mail, optionaler Vorname),
  - schliessbares Panel nach einem Download-Klick (`#download-nudge-form`), einmal pro Sitzung
    (`sessionStorage`-Schlüssel `sprech-einfach-newsletter-nudge`) und nicht nach erfolgreicher Anmeldung.
- Alle Formulare teilen sich die Logik in `assets/app.js` (`form[data-newsletter-form]`): E-Mail,
  nicht vorangekreuztes Pflicht-Häkchen, Honeypot-Feld, Absenden per `fetch` an
  `POST https://sprech-api.leiser.ai/newsletter`; Erfolg ersetzt die Felder durch den DOI-Hinweis.
- Kein JavaScript-Fallback: Die Formulare sind auf JavaScript angewiesen (`novalidate`, JSON-POST).
- Bestätigungsseite nach dem Klick auf den DOI-Link: `newsletter-bestaetigt.html`.
- LEISER AI: schmaler Produktstreifen unter dem Hero (`.leiser-strip`) und ausführlicher Block am
  Seitenende (`.leiser-promo`); beide verlinken auf https://leiser.ai/.
- Brevo: Liste `16` («Sprech-einfach Updates»), DOI-Template `19`, Absender `noreply@leiser.ai`,
  Vorname als Attribut `VORNAME` (so heisst das Standard-Vornamensfeld im Brevo-Konto).
- Schutz: erlaubte Herkunft (`ALLOWED_ORIGINS`), JSON-Pflicht, Grössenlimit, Honeypot, Validierung,
  5 Anfragen pro Minute und IP über das Cloudflare-Rate-Limit-Binding (plus lokaler Fallback).
- Umami-Events: `newsletter-signup` mit `location` (`hero`, `bottom`, `download-nudge`) nach
  erfolgreichem Absenden, `newsletter-nudge` mit `location: download` beim Einblenden des Panels,
  `outbound` mit Link `leiser-ai` für die Links auf https://leiser.ai/.

## Rückmeldungen & Testimonials

- Eigener Abschnitt `#feedback` vor den Downloads: kuratierte Testimonial-Sektion mit
  Durchschnittsnote (auf eine Dezimalstelle gerundet, max. 50 Einträge) und darunter das
  Rückmeldeformular `#feedback-form`.
- Formular: Bewertung 1–5 Sterne (Pflicht), Freitext (3–2000 Zeichen), Anzeigename (Pflicht, max. 60),
  optionale Rolle (max. 80), E-Mail für Rückfragen (Pflicht, wird nicht veröffentlicht), separates
  nicht vorangekreuztes Veröffentlichungs-Häkchen, Honeypot-Feld. Absenden per `fetch` an
  `POST https://sprech-api.leiser.ai/feedback`.
- Turnstile: Der Sitekey kommt aus `GET https://sprech-api.leiser.ai/config`. Das Skript
  `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit` wird erst geladen, wenn der
  Feedback-Abschnitt in Sichtweite kommt (IntersectionObserver mit 400 px Vorlauf) oder ein Feld
  fokussiert wird. Fehlt der Sitekey oder schlägt das Laden fehl, bleibt der Senden-Button deaktiviert
  und das Formular meldet «nicht verfügbar». Nach jedem Fehlversuch wird das Widget zurückgesetzt.
- Worker `POST /feedback`: Origin-Schutz, JSON-Pflicht, Grössenlimit 8192 Byte, Honeypot, Validierung,
  Turnstile-Prüfung (`TURNSTILE_SECRET`), Insert in D1-Tabelle `feedback` mit `published = 0`.
  Danach eine Brevo-Benachrichtigung an `FEEDBACK_NOTIFY_TO` (Default `info@leiser.ai`) mit Absender
  `noreply@leiser.ai` und Reply-To gleich der Feedback-E-Mail. Scheitert die Benachrichtigung, bleibt
  die Rückmeldung trotzdem gespeichert.
- Worker `GET /testimonials`: liefert nur Einträge mit `published = 1`, neueste zuerst, max. 50, mit
  `count` und `average` (eine Dezimalstelle); öffentliche Felder nur `displayName`, `role`, `rating`,
  `text`. Das Frontend rendert ausschliesslich per DOM/`textContent`.
- Worker `GET /config`: liefert den öffentlichen `turnstileSiteKey`.
- Schutz: 5 Rückmeldungen pro Minute und IP über das Cloudflare-Rate-Limit-Binding
  `FEEDBACK_RATE_LIMITER` (Namespace 1002, plus lokaler Fallback).
- Umami-Event: `feedback-submit` mit `rating` nach erfolgreichem Absenden.

### Rückmeldungen kuratieren (D1)

```sh
cd worker
# Eingegangene Rückmeldungen ansehen (inkl. E-Mail und Häkchen)
npx wrangler@4.177.0 d1 execute sprech-einfach-feedback --remote --command "SELECT id, created_at, rating, display_name, role, publish_consent, published, text FROM feedback ORDER BY id DESC LIMIT 20"
# Veröffentlichen – nur mit Veröffentlichungs-Häkchen
npx wrangler@4.177.0 d1 execute sprech-einfach-feedback --remote --command "UPDATE feedback SET published = 1 WHERE id = 42 AND publish_consent = 1"
# Zurückziehen oder löschen (z. B. auf Widerruf)
npx wrangler@4.177.0 d1 execute sprech-einfach-feedback --remote --command "UPDATE feedback SET published = 0 WHERE id = 42"
npx wrangler@4.177.0 d1 execute sprech-einfach-feedback --remote --command "DELETE FROM feedback WHERE id = 42"
```

Die Tabelle hat einen `CHECK (published = 0 OR publish_consent = 1)` – ohne Häkchen lässt sich ein
Eintrag in D1 nicht veröffentlichen.

### Worker deployen

Voraussetzungen: Cloudflare-Konto mit der Zone `leiser.ai`, Node.js ≥ 22.19 für Wrangler 4.177.

Einmalige Einrichtung für Feedback/Testimonials:

```sh
cd worker
npx wrangler@4.177.0 login            # oder CLOUDFLARE_API_TOKEN setzen
npx wrangler@4.177.0 d1 create sprech-einfach-feedback
# Ausgabe: database_id in worker/wrangler.toml eintragen (Platzhalter ersetzen)
npx wrangler@4.177.0 d1 migrations apply sprech-einfach-feedback --remote
```

Im Cloudflare-Dashboard unter Turnstile ein Widget (Managed) für den Hostname `heinz-leiser-ai.github.io`
anlegen. Den Sitekey in `worker/wrangler.toml` unter `TURNSTILE_SITE_KEY` eintragen, das Secret aus dem
Widget per `secret put TURNSTILE_SECRET` setzen.

```sh
npx wrangler@4.177.0 secret put BREVO_API_KEY
npx wrangler@4.177.0 secret put TURNSTILE_SECRET
npx wrangler@4.177.0 deploy
```

- Das Secret `BREVO_API_KEY` ist der restricted Brevo-API-Key (Kontakte + Transactional E-Mail),
  hinterlegt im macOS-Schlüsselbund unter Dienst `sprech-einfach-brevo-api`, Account `worker`.
  Niemals in Dateien oder Commits ablegen; `worker/.dev.vars` ist für lokale Tests gedacht und in
  `.gitignore`.
- Die Route `sprech-api.leiser.ai` ist in `wrangler.toml` als Custom Domain eingetragen. Cloudflare
  legt den DNS-Eintrag (CNAME, proxied) beim Deploy automatisch an. Von Hand wäre es ein CNAME auf den
  Worker-Hostname in der Zone `leiser.ai` (Cloudflare-Proxy aktiv); bei `workers_dev = false` gibt es
  keinen `*.workers.dev`-Hostname, der Deploy übernimmt die Domain also selbst.
- Nach dem Deploy prüfen: `curl https://sprech-api.leiser.ai/health` liefert `{"ok":true,...}`,
  `curl https://sprech-api.leiser.ai/config` den Turnstile-Sitekey und
  `curl https://sprech-api.leiser.ai/testimonials` `{"ok":true,"count":0,...}`.

Lokale Tests:

```sh
cd worker
npm test                               # Unit-Tests mit gemocktem Brevo, Turnstile und D1
npx wrangler@4.177.0 dev               # lokaler Worker auf http://localhost:8787
```

Für lokale Entwicklung eines `.dev.vars` (nicht committen):

```
BREVO_API_KEY=...
TURNSTILE_SECRET=...
TURNSTILE_SITE_KEY=...
ALLOWED_ORIGINS=http://localhost:8000,http://127.0.0.1:8000
```

## Release aktualisieren

Die Download-Karten in `index.html` enthalten Version, Dateinamen, Grössen und SHA-256-Summen fest
eingetragen. Für eine neue Version:

1. Neues Release `vX.Y.Z` in diesem Repository anlegen und die Pakete aus dem privaten
   App-Repository anhängen.
2. In `index.html` die Release-URLs (`releases/download/v0.2.0/...`), Dateinamen, Grössen,
   SHA-256-Summen, die Versionsangaben und die Meta-Angaben aktualisieren.
3. Änderungen auf `main` pushen; GitHub Pages veröffentlicht automatisch.
