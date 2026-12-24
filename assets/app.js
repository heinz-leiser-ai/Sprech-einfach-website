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

  const newsletterForm = document.getElementById("newsletter-form");

  if (newsletterForm) {
    const endpoint = newsletterForm.getAttribute("action") || "https://sprech-api.leiser.ai/newsletter";
    const fields = newsletterForm.querySelector(".newsletter-fields");
    const done = newsletterForm.querySelector(".newsletter-done");
    const doneText = newsletterForm.querySelector("[data-newsletter-done-text]");
    const status = newsletterForm.querySelector(".form-status");
    const submitButton = newsletterForm.querySelector('button[type="submit"]');
    const resetButton = newsletterForm.querySelector("[data-newsletter-reset]");
    const emailInput = newsletterForm.querySelector('input[name="email"]');
    const firstNameInput = newsletterForm.querySelector('input[name="firstName"]');
    const consentInput = newsletterForm.querySelector('input[name="consent"]');
    const honeypotInput = newsletterForm.querySelector('input[name="website"]');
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

    function looksLikeEmail(value) {
      return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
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

    function trackNewsletterSignup() {
      try {
        if (window.umami && typeof window.umami.track === "function") {
          window.umami.track("newsletter-signup");
        }
      } catch {
        // Statistik darf die Anmeldung nicht stören.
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
      trackNewsletterSignup();
    }

    if (resetButton) {
      resetButton.addEventListener("click", () => {
        if (done) {
          done.hidden = true;
        }
        if (fields) {
          fields.hidden = false;
        }
        newsletterForm.reset();
        clearErrorOnInput();
        if (emailInput) {
          emailInput.focus();
        }
      });
    }

    if (emailInput && consentInput && submitButton) {
      emailInput.addEventListener("input", clearErrorOnInput);
      consentInput.addEventListener("change", clearErrorOnInput);

      newsletterForm.addEventListener("submit", (event) => {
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
  }
})();
