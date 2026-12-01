// Pure parts of `pnpm db:search`: FTS query building, rank fusion, argument parsing, filters.

import { normalize, topK } from './vectors.js'

export const USAGE = 'Usage: pnpm db:search "<query>" [--since YYYY-MM[-DD]] [--folder <text>] [--limit N]'

/** Each word (letters/digits, 2+ chars) double-quoted and ORed; null when there are none. */
export function ftsQuery(text) {
  const words = (text.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1)
  return words.length ? words.map((w) => `"${w}"`).join(' OR ') : null
}

/** Reciprocal rank fusion of ranked id lists, best first. */
export function rrf(lists, k = 60) {
  const scores = new Map()
  for (const list of lists) {
    list.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1)))
  }
  return [...scores].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score)
}

export function parseArgs(argv) {
  const words = []
  const out = { query: undefined, since: undefined, folder: undefined, limit: 20 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--since') out.since = argv[++i]
    else if (a === '--folder') out.folder = argv[++i]
    else if (a === '--limit') out.limit = Number(argv[++i])
    else if (!a.startsWith('--')) words.push(a)
    else throw new Error(USAGE)
  }
  out.query = words.join(' ')
  if (!out.query.trim()) throw new Error(USAGE)
  if (out.since !== undefined && !/^\d{4}-\d{2}(-\d{2})?$/.test(out.since)) throw new Error(`--since must be YYYY-MM or YYYY-MM-DD. ${USAGE}`)
  if (!Number.isInteger(out.limit) || out.limit < 1) throw new Error(`--limit must be a positive integer. ${USAGE}`)
  return out
}

export function matchesFilters(b, { since, folder } = {}) {
  if (since && !(b.created >= since)) return false
  if (folder && !b.path.toLowerCase().includes(folder.toLowerCase())) return false
  return true
}

/** Ids by similarity to the query; `{ ids: [], warning }` when it cannot be embedded. */
export async function vectorSearch({ pick, index, query, limit, accept }) {
  try {
    const [vec] = await (await pick()).embed([query])
    if (!vec) throw new Error('the query could not be embedded')
    if (vec.length !== index.dims) throw new Error(`the query vector has ${vec.length} dimensions but the index holds ${index.dims}; is another model serving embeddings?`)
    return { ids: topK(index, normalize(vec), limit, accept).map((r) => r.id) }
  } catch (error) {
    return { ids: [], warning: `${error.message} (keyword results only)` }
  }
}
