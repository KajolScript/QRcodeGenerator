import { readDesign } from './design.js';

// Each code keeps this many saved designs. A logo can make one design fairly large.
export const MAX_REVISIONS = 50;
const PAGE_SIZE = 6;

// Adds a revision unless the design is the same as the latest one. Returns its number.
export async function saveRevision(db, linkId, design) {
    const [latest] = await db.query(
        'SELECT revision, design FROM design_revisions WHERE link_id = $1 ORDER BY revision DESC LIMIT 1',
        [linkId],
    );
    if (latest?.design === design) return Number(latest.revision);
    const revision = latest ? Number(latest.revision) + 1 : 1;
    await db.query('INSERT INTO design_revisions (link_id, revision, design) VALUES ($1, $2, $3)',
        [linkId, revision, design]);
    await db.query('DELETE FROM design_revisions WHERE link_id = $1 AND revision <= $2',
        [linkId, revision - MAX_REVISIONS]);
    return revision;
}

// Newest first, a few at a time, so that logos do not make one response too large.
export async function listRevisions(db, linkId, before) {
    const rows = await db.query(
        `SELECT revision, design, created_at FROM design_revisions
         WHERE link_id = $1 AND ($2::int IS NULL OR revision < $2::int)
         ORDER BY revision DESC LIMIT $3`,
        [linkId, before, PAGE_SIZE + 1],
    );
    const [{ total }] = await db.query('SELECT COUNT(*) AS total FROM design_revisions WHERE link_id = $1', [linkId]);
    return {
        total: Number(total),
        more: rows.length > PAGE_SIZE,
        revisions: rows.slice(0, PAGE_SIZE).map((row) => ({
            revision: Number(row.revision),
            created_at: row.created_at,
            design: readDesign(row.design),
        })),
    };
}
