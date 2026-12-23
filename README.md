# Sprech-einfach – Website

Statische Landing Page für **Sprech-einfach** (lokales Diktat für macOS, Windows und Linux) mit
Direkt-Downloads für alle drei Betriebssysteme.

- Live: https://heinz-leiser-ai.github.io/Sprech-einfach-website/
- Gehostet über GitHub Pages aus dem Branch `main` (Root).
- Keine Build-Tools, keine externen Ressourcen, keine Tracker: reines HTML, CSS und JavaScript.
- Die Download-Links zeigen auf die Release-Assets dieses Repositorys (`releases/download/v0.1.0/...`).

## Aufbau

```
index.html          Landing Page (Produkt, Funktionen, Ansichten, Downloads, Hinweise, FAQ)
datenschutz.html    Datenschutzerklärung für Website und App (verlinkt aus Footer und DOI-Mail)
assets/styles.css   Panzer-Glas-Theme (Farben und Formen aus der App)
assets/app.js       Plattform-Erkennung für den Hero-Button, SHA-256 kopieren, Galerie-Lightbox
assets/img/         App-Icon und Screenshots der Oberfläche (WebP)
.nojekyll           verhindert die Jekyll-Verarbeitung auf GitHub Pages
```

## Release aktualisieren

Die Download-Karten in `index.html` enthalten Version, Dateinamen, Grössen und SHA-256-Summen fest
eingetragen. Für eine neue Version:

1. Neues Release `vX.Y.Z` in diesem Repository anlegen und die Pakete aus dem privaten
   App-Repository anhängen.
2. In `index.html` die Release-URLs (`releases/download/v0.1.0/...`), Dateinamen, Grössen,
   SHA-256-Summen, die Versionsangaben und die Meta-Angaben aktualisieren.
3. Änderungen auf `main` pushen; GitHub Pages veröffentlicht automatisch.
