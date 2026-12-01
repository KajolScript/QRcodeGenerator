CREATE TABLE IF NOT EXISTS design_revisions (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    link_id    BIGINT      NOT NULL REFERENCES links(id) ON DELETE CASCADE,
    revision   INTEGER     NOT NULL,
    design     TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (link_id, revision)
);

INSERT INTO design_revisions (link_id, revision, design, created_at)
SELECT id, 1, design, updated_at FROM links
WHERE design IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM design_revisions WHERE design_revisions.link_id = links.id);
