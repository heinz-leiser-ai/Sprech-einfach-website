(() => {
  "use strict";

  /* ---------- Plattform erkennen & Hero-Download setzen ---------- */

  const OS_LABELS = {
    macos: "macOS",
    windows: "Windows",
    linux: "Linux",
  };

  const OS_ARCH = {
    macos: "Intel x64, auf Apple Silicon via Rosetta 2",
    windows: "x64",
    linux: "x86_64",
  };

  function detectOS() {
    const ua = navigator.userAgent || "";
    const platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
    const touchMac = /Mac/i.test(platform) && navigator.maxTouchPoints > 1;

    if (/Win/i.test(platform) || /Windows/i.test(ua)) {
      return "windows";
    }
    if (/Mac/i.test(platform) || /Mac OS X/i.test(ua)) {
      return touchMac ? null : "macos";
    }
    if (/Android/i.test(ua)) {
      return null;
    }
    if (/Linux|X11/i.test(platform) || /Linux/i.test(ua)) {
      return "linux";
    }
    return null;
  }

  const heroButton = document.getElementById("hero-download");
  const heroDetected = document.getElementById("hero-detected");
  const os = detectOS();

  if (heroButton && os) {
    const card = document.getElementById("dl-" + os);
    if (card && card.href) {
      const name = card.dataset.name || "";
      const size = card.dataset.size || "";
      heroButton.href = card.href;

      const meta = document.createElement("span");
      meta.className = "btn-meta";
      meta.textContent = name && size ? name + " · " + size : name || size;
      heroButton.textContent = "Für " + OS_LABELS[os] + " laden ";
      if (meta.textContent) {
        heroButton.appendChild(meta);
      }

      if (heroDetected) {
        heroDetected.textContent =
          "Erkannt: " + OS_LABELS[os] + " (" + OS_ARCH[os] + ") · Version 0.2.0";
      }

      heroButton.dataset.umamiEvent = "download";
      heroButton.dataset.umamiEventFile = card.dataset.umamiEventFile || card.href.split("/").pop() || name;
      heroButton.dataset.umamiEventPlatform = card.dataset.umamiEventPlatform || os;
      heroButton.dataset.umamiEventPackage = card.dataset.umamiEventPackage || name.toLowerCase();
      heroButton.dataset.umamiEventSource = "hero";
    }
  } else if (heroButton) {
    heroButton.dataset.umamiEvent = "cta";
    heroButton.dataset.umamiEventTarget = "download";
    heroButton.dataset.umamiEventLocation = "hero";
  }

  /* ---------- SHA-256 kopieren ---------- */

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }

  document.querySelectorAll(".copy-btn").forEach((button) => {
    const original = button.textContent.trim();
    let timer = 0;

    button.addEventListener("click", () => {
      const hash = button.dataset.hash || "";
      if (!hash) {
        return;
      }
      copyText(hash).then((result) => {
        const ok = result !== false;
        button.textContent = ok ? "Kopiert" : "Fehler";
        button.classList.toggle("copied", ok);
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          button.textContent = original;
          button.classList.remove("copied");
        }, 1600);
      });
    });
  });

  /* ---------- Galerie-Lightbox ---------- */

  const dialog = document.getElementById("lightbox");
  const lightboxImg = document.getElementById("lightbox-img");
  const lightboxTitle = document.getElementById("lightbox-title");

  if (dialog && lightboxImg && lightboxTitle && typeof dialog.showModal === "function") {
    document.querySelectorAll(".shot").forEach((shot) => {
      shot.addEventListener("click", () => {
        const full = shot.dataset.full;
        const img = shot.querySelector("img");
        if (!full) {
          return;
        }
        lightboxImg.src = full;
        lightboxImg.alt = img ? img.alt : "";
        lightboxTitle.textContent = shot.dataset.title || "";
        dialog.showModal();
      });
    });

    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) {
        dialog.close();
      }
    });

    const closeButton = dialog.querySelector("[data-close]");
    if (closeButton) {
      closeButton.addEventListener("click", () => dialog.close());
    }
  }

  /* ---------- Newsletter ---------- */

  const newsletterState = { signedUp: false };

  function looksLikeEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
  }

  function trackUmami(name, data) {
    try {
      if (window.umami && typeof window.umami.track === "function") {
        window.umami.track(name, data);
      }
    } catch {
      // Statistik darf die Anmeldung nicht stören.
    }
  }

  document.querySelectorAll("form[data-newsletter-form]").forEach((form) => {
    const endpoint = form.getAttribute("action") || "https://sprech-api.leiser.ai/newsletter";
    const location = form.dataset.newsletterLocation || "unbekannt";
    const fields = form.querySelector(".newsletter-fields");
    const done = form.querySelector(".newsletter-done");
    const doneText = form.querySelector("[data-newsletter-done-text]");
    const status = form.querySelector(".form-status");
    const submitButton = form.querySelector('button[type="submit"]');
    const resetButton = form.querySelector("[data-newsletter-reset]");
    const emailInput = form.querySelector('input[name="email"]');
    const firstNameInput = form.querySelector('input[name="firstName"]');
    const consentInput = form.querySelector('input[name="consent"]');
    const honeypotInput = form.querySelector('input[name="website"]');
    const submitMarkup = submitButton ? submitButton.innerHTML : "";

    function setStatus(message, state) {
      if (!status) {
        return;
      }
      status.textContent = message;
      if (state) {
        status.dataset.state = state;
      } else {
        delete status.dataset.state;
      }
    }

    function clearErrorOnInput() {
      if (status && status.dataset.state === "error") {
        setStatus("", "");
      }
      if (emailInput) {
        emailInput.removeAttribute("aria-invalid");
      }
      if (consentInput) {
        consentInput.removeAttribute("aria-invalid");
      }
    }

    function showSuccess(email) {
      if (fields) {
        fields.hidden = true;
      }
      if (done) {
        done.hidden = false;
        if (doneText) {
          doneText.textContent =
            "Wir haben dir eine Bestätigungsmail an " +
            email +
            " geschickt. Klicke auf den Link in der E-Mail, um deine Anmeldung abzuschliessen.";
        }
        done.focus({ preventScroll: true });
      }
      setStatus("", "");
      newsletterState.signedUp = true;
      trackUmami("newsletter-signup", { location });
    }

    if (resetButton) {
      resetButton.addEventListener("click", () => {
        if (done) {
          done.hidden = true;
        }
        if (fields) {
          fields.hidden = false;
        }
        form.reset();
        clearErrorOnInput();
        if (emailInput) {
          emailInput.focus();
        }
      });
    }

    if (emailInput && consentInput && submitButton) {
      emailInput.addEventListener("input", clearErrorOnInput);
      consentInput.addEventListener("change", clearErrorOnInput);

      form.addEventListener("submit", (event) => {
        event.preventDefault();

        const email = emailInput.value.trim();
        const firstName = firstNameInput ? firstNameInput.value.trim() : "";

        if (email === "" || !looksLikeEmail(email) || !emailInput.checkValidity()) {
          setStatus("Bitte gib eine gültige E-Mail-Adresse ein.", "error");
          emailInput.setAttribute("aria-invalid", "true");
          emailInput.focus();
          return;
        }
        if (!consentInput.checked) {
          setStatus(
            "Bitte bestätige das Häkchen für Updates und neue Tools von LEISER AI.",
            "error"
          );
          consentInput.setAttribute("aria-invalid", "true");
          consentInput.focus();
          return;
        }

        const payload = {
          email,
          firstName,
          consent: true,
          website: honeypotInput ? honeypotInput.value : "",
        };

        submitButton.disabled = true;
        submitButton.textContent = "Wird gesendet …";
        setStatus("", "");

        fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(payload),
        })
          .then(async (response) => {
            let data = null;
            try {
              data = await response.json();
            } catch {
              data = null;
            }
            return { response, data };
          })
          .then(({ response, data }) => {
            if (response.ok && data && data.ok) {
              showSuccess(email);
              return;
            }
            if (response.status === 429) {
              setStatus(
                (data && data.message) ||
                  "Zu viele Anfragen in kurzer Zeit. Bitte warte einen Moment und versuche es erneut.",
                "error"
              );
              return;
            }
            setStatus(
              (data && data.message) ||
                "Die Anmeldung hat gerade nicht geklappt. Bitte versuche es in ein paar Minuten erneut.",
              "error"
            );
          })
          .catch(() => {
            setStatus(
              "Keine Verbindung zum Anmeldedienst. Bitte prüfe deine Internetverbindung und versuche es erneut.",
              "error"
            );
          })
          .finally(() => {
            submitButton.disabled = false;
            submitButton.innerHTML = submitMarkup;
          });
      });
    }
  });

  /* ---------- Newsletter-Hinweis nach dem Download-Klick ---------- */

  const downloadNudge = document.getElementById("download-nudge-form");
  const NUDGE_KEY = "sprech-einfach-newsletter-nudge";

  if (downloadNudge) {
    const nudgeClose = downloadNudge.querySelector("[data-download-nudge-close]");

    function nudgeAlreadyShown() {
      try {
        return window.sessionStorage.getItem(NUDGE_KEY) === "1";
      } catch {
        return false;
      }
    }

    function markNudgeShown() {
      try {
        window.sessionStorage.setItem(NUDGE_KEY, "1");
      } catch {
        // Ohne sessionStorage erscheint der Hinweis bei jedem Klick – auch gut.
      }
    }

    function openDownloadNudge() {
      if (newsletterState.signedUp || !downloadNudge.hidden || nudgeAlreadyShown()) {
        return;
      }
      downloadNudge.hidden = false;
      markNudgeShown();
      downloadNudge.focus({ preventScroll: true });
      trackUmami("newsletter-nudge", { location: "download" });
    }

    function closeDownloadNudge() {
      downloadNudge.hidden = true;
    }

    if (nudgeClose) {
      nudgeClose.addEventListener("click", closeDownloadNudge);
    }

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !downloadNudge.hidden) {
        closeDownloadNudge();
      }
    });

    document
      .querySelectorAll('a[data-umami-event="download"], a[href*="/releases/download/"]')
      .forEach((link) => {
        link.addEventListener("click", () => {
          window.setTimeout(openDownloadNudge, 60);
        });
      });
  }

  /* ---------- Testimonials ---------- */

  const TESTIMONIALS_ENDPOINT = "https://sprech-api.leiser.ai/testimonials";

  function formatAverage(value) {
    return Number(value).toFixed(1).replace(".", ",");
  }

  function renderTestimonialCard(item) {
    const card = document.createElement("article");
    card.className = "panel testimonial-card";

    const stars = document.createElement("p");
    stars.className = "testimonial-stars";
    stars.setAttribute("role", "img");
    stars.setAttribute("aria-label", item.rating + " von 5 Sternen");
    stars.textContent = "★".repeat(item.rating) + "☆".repeat(5 - item.rating);

    const text = document.createElement("p");
    text.className = "testimonial-text";
    text.textContent = item.text;

    const meta = document.createElement("footer");
    meta.className = "testimonial-meta";
    const name = document.createElement("strong");
    name.textContent = item.displayName;
    meta.appendChild(name);
    if (item.role) {
      const role = document.createElement("span");
      role.textContent = item.role;
      meta.appendChild(role);
    }

    card.appendChild(stars);
    card.appendChild(text);
    card.appendChild(meta);
    return card;
  }

  const testimonialBlock = document.getElementById("testimonial-block");

  if (testimonialBlock) {
    const summary = document.getElementById("testimonial-summary");
    const grid = document.getElementById("testimonial-grid");
    const empty = document.getElementById("testimonial-empty");
    const averageEl = document.getElementById("testimonial-average");
    const averageStars = document.getElementById("testimonial-average-stars");
    const countEl = document.getElementById("testimonial-count");

    fetch(TESTIMONIALS_ENDPOINT, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("Testimonials konnten nicht geladen werden.");
        }
        return response.json();
      })
      .then((data) => {
        if (!data || data.ok !== true || !Array.isArray(data.testimonials)) {
          throw new Error("Ungültige Testimonials-Antwort.");
        }
        const items = data.testimonials
          .filter(
            (item) =>
              item &&
              typeof item.displayName === "string" &&
              item.displayName.trim() !== "" &&
              typeof item.text === "string" &&
              item.text.trim() !== "" &&
              Number.isInteger(item.rating) &&
              item.rating >= 1 &&
              item.rating <= 5
          )
          .map((item) => ({
            displayName: item.displayName.trim(),
            role: typeof item.role === "string" ? item.role.trim() : "",
            rating: item.rating,
            text: item.text.trim(),
          }));

        if (items.length === 0) {
          if (empty) {
            empty.hidden = false;
          }
          testimonialBlock.hidden = false;
          return;
        }

        const average = items.reduce((sum, item) => sum + item.rating, 0) / items.length;
        if (averageEl) {
          averageEl.textContent = formatAverage(average);
        }
        if (averageStars) {
          const fill = averageStars.querySelector(".rating-stars-fill");
          if (fill) {
            fill.style.width = Math.round((average / 5) * 100) + "%";
          }
        }
        if (countEl) {
          countEl.textContent =
            items.length === 1
              ? "1 veröffentlichte Rückmeldung"
              : items.length + " veröffentlichte Rückmeldungen";
        }
        if (summary) {
          summary.hidden = false;
        }
        if (grid) {
          grid.textContent = "";
          items.forEach((item) => grid.appendChild(renderTestimonialCard(item)));
          grid.hidden = false;
        }
        if (empty) {
          empty.hidden = true;
        }
        testimonialBlock.hidden = false;
      })
      .catch(() => {
        // Ohne Worker (z. B. vor dem Deploy) bleibt die Testimonial-Fläche ruhig verborgen.
      });
  }

  /* ---------- Rückmeldeformular ---------- */

  const FEEDBACK_CONFIG_ENDPOINT = "https://sprech-api.leiser.ai/config";
  const TURNSTILE_SCRIPT_URL =
    "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  const FEEDBACK_RATING_LABELS = {
    1: "Gar nicht zufrieden",
    2: "Eher nicht zufrieden",
    3: "Geht so",
    4: "Gut",
    5: "Begeistert",
  };

  const feedbackForm = document.getElementById("feedback-form");

  if (feedbackForm) {
    const endpoint = feedbackForm.getAttribute("action") || "https://sprech-api.leiser.ai/feedback";
    const fields = feedbackForm.querySelector(".feedback-fields");
    const done = feedbackForm.querySelector(".feedback-done");
    const doneText = feedbackForm.querySelector("[data-feedback-done-text]");
    const status = feedbackForm.querySelector(".form-status");
    const submitButton = feedbackForm.querySelector('button[type="submit"]');
    const resetButton = feedbackForm.querySelector("[data-feedback-reset]");
    const ratingInputs = Array.from(feedbackForm.querySelectorAll('input[name="rating"]'));
    const ratingHint = document.getElementById("feedback-rating-hint");
    const textInput = feedbackForm.querySelector('textarea[name="text"]');
    const displayNameInput = feedbackForm.querySelector('input[name="displayName"]');
    const roleInput = feedbackForm.querySelector('input[name="role"]');
    const emailInput = feedbackForm.querySelector('input[name="email"]');
    const publishInput = feedbackForm.querySelector('input[name="publishConsent"]');
    const honeypotInput = feedbackForm.querySelector('input[name="website"]');
    const turnstileContainer = feedbackForm.querySelector("[data-turnstile]");
    const submitMarkup = submitButton ? submitButton.innerHTML : "";

    let turnstileWidgetId = null;
    let turnstileToken = "";
    let turnstileReady = false;
    let turnstileFailed = false;
    let turnstileInitStarted = false;
    let submitting = false;
    let submitted = false;

    function setStatus(message, state) {
      if (!status) {
        return;
      }
      status.textContent = message;
      if (state) {
        status.dataset.state = state;
      } else {
        delete status.dataset.state;
      }
    }

    function markInvalid(input) {
      if (input) {
        input.setAttribute("aria-invalid", "true");
      }
    }

    function clearErrorOnInput() {
      if (status && status.dataset.state === "error") {
        setStatus("", "");
      }
      [textInput, displayNameInput, roleInput, emailInput].forEach((input) => {
        if (input) {
          input.removeAttribute("aria-invalid");
        }
      });
    }

    function showUnavailable() {
      turnstileFailed = true;
      if (submitButton) {
        submitButton.disabled = true;
      }
      setStatus(
        "Das Rückmeldeformular ist gerade nicht verfügbar. Bitte versuche es in ein paar Minuten noch einmal.",
        "error"
      );
    }

    function loadTurnstileScript() {
      if (window.turnstile && typeof window.turnstile.render === "function") {
        return Promise.resolve();
      }
      return new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = TURNSTILE_SCRIPT_URL;
        script.async = true;
        script.defer = true;
        script.dataset.turnstileScript = "1";
        script.addEventListener("load", () => resolve());
        script.addEventListener("error", () =>
          reject(new Error("Turnstile-Skript konnte nicht geladen werden."))
        );
        document.head.appendChild(script);
      });
    }

    function resetTurnstile() {
      turnstileToken = "";
      if (
        turnstileWidgetId !== null &&
        window.turnstile &&
        typeof window.turnstile.reset === "function"
      ) {
        try {
          window.turnstile.reset(turnstileWidgetId);
        } catch {
          // Beim nächsten Absenden wird ein neues Token angefordert.
        }
      }
    }

    function initFeedback() {
      if (turnstileInitStarted) {
        return;
      }
      turnstileInitStarted = true;

      fetch(FEEDBACK_CONFIG_ENDPOINT, {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
      })
        .then(async (response) => {
          if (!response.ok) {
            throw new Error("Konfiguration nicht erreichbar.");
          }
          return response.json();
        })
        .then((config) => {
          const siteKey =
            config && typeof config.turnstileSiteKey === "string"
              ? config.turnstileSiteKey.trim()
              : "";
          if (!siteKey) {
            throw new Error("Kein Turnstile-Sitekey konfiguriert.");
          }
          return loadTurnstileScript().then(() => siteKey);
        })
        .then((siteKey) => {
          if (!window.turnstile || typeof window.turnstile.render !== "function") {
            throw new Error("Turnstile nicht verfügbar.");
          }
          if (!turnstileContainer) {
            throw new Error("Turnstile-Container fehlt.");
          }
          turnstileWidgetId = window.turnstile.render(turnstileContainer, {
            sitekey: siteKey,
            theme: "dark",
            language: "de",
            size: window.matchMedia("(max-width: 480px)").matches ? "compact" : "flexible",
            callback(token) {
              turnstileToken = typeof token === "string" ? token : "";
            },
            "expired-callback"() {
              turnstileToken = "";
            },
            "timeout-callback"() {
              turnstileToken = "";
            },
            "error-callback"() {
              turnstileToken = "";
              setStatus(
                "Die Spam-Prüfung hat nicht geklappt. Bitte lade die Seite neu und versuche es noch einmal.",
                "error"
              );
              return true;
            },
          });
          turnstileReady = true;
          if (submitButton) {
            submitButton.disabled = false;
          }
        })
        .catch(() => {
          showUnavailable();
        });
    }

    const feedbackSection = document.getElementById("feedback");

    if (feedbackSection && "IntersectionObserver" in window) {
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            observer.disconnect();
            initFeedback();
          }
        },
        { rootMargin: "400px 0px" }
      );
      observer.observe(feedbackSection);
    } else {
      initFeedback();
    }
    feedbackForm.addEventListener("focusin", initFeedback, { once: true });

    ratingInputs.forEach((input) => {
      input.addEventListener("change", () => {
        const label = FEEDBACK_RATING_LABELS[input.value];
        if (ratingHint) {
          ratingHint.textContent =
            input.value + " von 5 Sternen" + (label ? " – " + label : "");
        }
        clearErrorOnInput();
      });
    });

    if (resetButton) {
      resetButton.addEventListener("click", () => {
        submitted = false;
        if (done) {
          done.hidden = true;
        }
        if (fields) {
          fields.hidden = false;
        }
        feedbackForm.reset();
        if (ratingHint) {
          ratingHint.textContent = "Bitte Sterne wählen.";
        }
        clearErrorOnInput();
        if (submitButton) {
          submitButton.disabled = turnstileFailed;
          submitButton.innerHTML = submitMarkup;
        }
        resetTurnstile();
        if (ratingInputs.length > 0) {
          ratingInputs[ratingInputs.length - 1].focus();
        }
      });
    }

    if (submitButton && textInput && displayNameInput && emailInput) {
      [textInput, displayNameInput, roleInput, emailInput].forEach((input) => {
        if (input) {
          input.addEventListener("input", clearErrorOnInput);
        }
      });
      if (publishInput) {
        publishInput.addEventListener("change", clearErrorOnInput);
      }

      feedbackForm.addEventListener("submit", (event) => {
        event.preventDefault();
        if (submitting) {
          return;
        }

        const ratingInput = ratingInputs.find((input) => input.checked);
        const rating = ratingInput ? Number(ratingInput.value) : 0;
        const text = textInput.value.trim();
        const displayName = displayNameInput.value.trim();
        const role = roleInput ? roleInput.value.trim() : "";
        const email = emailInput.value.trim();
        const publishConsent = publishInput ? publishInput.checked : false;
        const website = honeypotInput ? honeypotInput.value : "";

        clearErrorOnInput();

        if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
          setStatus("Bitte wähle eine Bewertung zwischen 1 und 5 Sternen.", "error");
          if (ratingInputs.length > 0) {
            ratingInputs[ratingInputs.length - 1].focus();
          }
          return;
        }
        if (text.length < 3) {
          setStatus("Bitte schreibe eine Rückmeldung mit mindestens 3 Zeichen.", "error");
          markInvalid(textInput);
          textInput.focus();
          return;
        }
        if (displayName === "") {
          setStatus("Bitte gib einen Anzeigenamen an.", "error");
          markInvalid(displayNameInput);
          displayNameInput.focus();
          return;
        }
        if (displayName.length > 60) {
          setStatus("Der Anzeigename darf höchstens 60 Zeichen lang sein.", "error");
          markInvalid(displayNameInput);
          displayNameInput.focus();
          return;
        }
        if (role.length > 80) {
          setStatus("Die Rolle darf höchstens 80 Zeichen lang sein.", "error");
          markInvalid(roleInput);
          if (roleInput) {
            roleInput.focus();
          }
          return;
        }
        if (email === "" || !looksLikeEmail(email) || !emailInput.checkValidity()) {
          setStatus("Bitte gib eine gültige E-Mail-Adresse für Rückfragen ein.", "error");
          markInvalid(emailInput);
          emailInput.focus();
          return;
        }
        if (turnstileFailed) {
          setStatus(
            "Das Rückmeldeformular ist gerade nicht verfügbar. Bitte versuche es in ein paar Minuten noch einmal.",
            "error"
          );
          return;
        }
        if (!turnstileReady || !turnstileToken) {
          setStatus(
            "Die Spam-Prüfung ist noch nicht abgeschlossen. Bitte warte einen Moment und versuche es erneut.",
            "error"
          );
          initFeedback();
          return;
        }

        submitting = true;
        submitButton.disabled = true;
        submitButton.textContent = "Wird gesendet …";
        setStatus("", "");

        fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            rating,
            text,
            displayName,
            role,
            email,
            publishConsent,
            website,
            turnstileToken,
          }),
        })
          .then(async (response) => {
            let data = null;
            try {
              data = await response.json();
            } catch {
              data = null;
            }
            return { response, data };
          })
          .then(({ response, data }) => {
            if (response.ok && data && data.ok) {
              submitted = true;
              if (fields) {
                fields.hidden = true;
              }
              if (done) {
                done.hidden = false;
                if (doneText && typeof data.message === "string" && data.message.trim() !== "") {
                  doneText.textContent = data.message;
                }
                done.focus({ preventScroll: true });
              }
              setStatus("", "");
              trackUmami("feedback-submit", { rating });
              return;
            }
            if (response.status === 429) {
              setStatus(
                (data && data.message) ||
                  "Zu viele Rückmeldungen in kurzer Zeit. Bitte warte einen Moment und versuche es erneut.",
                "error"
              );
              return;
            }
            setStatus(
              (data && data.message) ||
                "Die Rückmeldung konnte gerade nicht gesendet werden. Bitte versuche es in ein paar Minuten noch einmal.",
              "error"
            );
          })
          .catch(() => {
            setStatus(
              "Keine Verbindung zum Rückmeldedienst. Bitte prüfe deine Internetverbindung und versuche es erneut.",
              "error"
            );
          })
          .finally(() => {
            submitting = false;
            if (!submitted) {
              if (submitButton) {
                submitButton.disabled = turnstileFailed;
                submitButton.innerHTML = submitMarkup;
              }
              resetTurnstile();
            }
          });
      });
    }
  }
})();
