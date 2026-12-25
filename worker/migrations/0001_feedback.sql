-- Rückmeldungen und kuratierte Testimonials (Datenschutz Abschnitt 5).
-- Veröffentlicht werden nur Anzeigename, Rolle, Sterne und Text; E-Mail bleibt intern.
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  text TEXT NOT NULL CHECK (length(text) BETWEEN 3 AND 2000),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 60),
  role TEXT NOT NULL DEFAULT '' CHECK (length(role) <= 80),
  email TEXT NOT NULL,
  publish_consent INTEGER NOT NULL DEFAULT 0 CHECK (publish_consent IN (0, 1)),
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  created_at TEXT NOT NULL,
  CHECK (published = 0 OR publish_consent = 1)
);

CREATE INDEX IF NOT EXISTS idx_feedback_published
  ON feedback (published, created_at DESC, id DESC);
