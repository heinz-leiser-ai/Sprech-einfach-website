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
})();
