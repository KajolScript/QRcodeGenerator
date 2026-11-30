CREATE TABLE IF NOT EXISTS links (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    slug            TEXT        NOT NULL UNIQUE,
    title           TEXT        NOT NULL,
    destination_url TEXT        NOT NULL,
    is_active       BOOLEAN     NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS scans (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    link_id      BIGINT      NOT NULL REFERENCES links(id) ON DELETE CASCADE,
    scanned_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    device_type  TEXT        NOT NULL,
    os           TEXT        NOT NULL,
    browser      TEXT        NOT NULL,
    country      TEXT,
    city         TEXT,
    visitor_hash TEXT        NOT NULL
);

CREATE INDEX IF NOT EXISTS scans_link_time ON scans (link_id, scanned_at);

CREATE TABLE IF NOT EXISTS rate_limits (
    key          TEXT    PRIMARY KEY,
    window_start BIGINT  NOT NULL,
    hits         INTEGER NOT NULL
);
