// What the embedding index, search, classifier and eval may see in the Raindrop mirror.
// `!nfo` is off-limits ("do not touch, do not list", docs/RAINDROP-CLEANUP.md): it is dropped
// here, at the one place mirror rows are read, so nothing downstream can leak it.

export const UNSORTED_ID = -1
export const REVIEW_ID = 77312734
export const OFF_LIMITS_ROOT = '!nfo'

export const isOffLimitsPath = (p) => p === OFF_LIMITS_ROOT || p.startsWith(`${OFF_LIMITS_ROOT} / `)

/** Every bookmark outside `!nfo`, with its collection path; null text fields become ''. */
export function readBookmarks(mirrorDb) {
  const rows = mirrorDb.prepare(`
    SELECT r.id, r.title, r.link, r.domain, r.excerpt, r.note, r.created, r.collection_id, c.path
    FROM raindrops r JOIN collections c ON c.id = r.collection_id
  `).all()
  return rows
    .filter((r) => !isOffLimitsPath(r.path))
    .map((r) => ({
      id: r.id,
      title: r.title ?? '',
      link: r.link ?? '',
      domain: r.domain ?? '',
      excerpt: r.excerpt ?? '',
      note: r.note ?? '',
      created: r.created ?? '',
      collection_id: r.collection_id,
      path: r.path,
    }))
}

/** REVIEW and every collection under it; empty when REVIEW is not in the mirror. */
export function reviewCollectionIds(mirrorDb) {
  const rows = mirrorDb.prepare(`
    WITH RECURSIVE sub(id) AS (
      SELECT id FROM collections WHERE id = ?
      UNION ALL SELECT c.id FROM collections c JOIN sub ON c.parent_id = sub.id
    ) SELECT id FROM sub
  `).all(REVIEW_ID)
  return new Set(rows.map((r) => r.id))
}

/** A filed bookmark the classifier may learn from: not Unsorted, not REVIEW (and never !nfo, already dropped). */
export function isEligibleNeighbour(b, reviewIds) {
  return b.collection_id !== UNSORTED_ID && !reviewIds.has(b.collection_id) && !isOffLimitsPath(b.path)
}

/** The 21 top-level buckets: the category under `Apps & Services`, else the root (`Saved`, `Society`). */
export function topLevel(path) {
  const parts = path.split(' / ')
  return parts[0] === 'Apps & Services' && parts[1] ? parts[1] : parts[0]
}
