ALTER TABLE links ADD COLUMN IF NOT EXISTS form_mode TEXT NOT NULL DEFAULT 'off'
    CHECK (form_mode IN ('off', 'optional', 'required'));

CREATE TABLE IF NOT EXISTS leads (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    link_id         BIGINT      NOT NULL REFERENCES links(id) ON DELETE CASCADE,
    scan_id         BIGINT      UNIQUE REFERENCES scans(id) ON DELETE CASCADE,
    name            TEXT        NOT NULL,
    phone           TEXT,
    email           TEXT,
    consent_version TEXT        NOT NULL,
    consent_notice  TEXT        NOT NULL,
    consented_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS leads_link_time ON leads (link_id, consented_at);
