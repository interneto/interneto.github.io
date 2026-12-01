// Pure parts of `pnpm db:eval`: reproducible samples, leave-one-out, metrics.

import { topLevel } from './scope.js'

export const BUCKETS = ['≥0.9', '0.7–0.9', '0.5–0.7', '0.3–0.5', '<0.3']

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** n items drawn without replacement with a seeded PRNG (partial Fisher–Yates on a copy). */
export function sampleRandom(items, n, seed) {
  const pool = [...items]
  const rand = mulberry32(seed)
  const take = Math.min(n, pool.length)
  for (let i = 0; i < take; i++) {
    const j = i + Math.floor(rand() * (pool.length - i))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  return pool.slice(0, take)
}

export function sampleRecent(items, n) {
  return [...items].sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0)).slice(0, n)
}

/** Neighbour filter for one sampled bookmark: never itself, never a bookmark with the same link. */
export function leaveOneOutAccept(target, byLink, eligible) {
  const same = new Set(byLink.get(target.link) ?? [])
  same.add(target.id)
  return (id) => !same.has(id) && eligible(id)
}

export function bucket(c) {
  if (c >= 0.9) return '≥0.9'
  if (c >= 0.7) return '0.7–0.9'
  if (c >= 0.5) return '0.5–0.7'
  if (c >= 0.3) return '0.3–0.5'
  return '<0.3'
}

/** rows: { truth:{collection_id, path}, proposal:{collection_id, path, confidence}|null, candidates:number[], seconds } */
export function metrics(rows, minConfidence) {
  const n = rows.length
  const share = (count, of = n) => (of ? count / of : 0)
  const exactOf = (r) => r.proposal != null && r.proposal.collection_id === r.truth.collection_id
  const buckets = Object.fromEntries(BUCKETS.map((b) => [b, { n: 0, exact: 0 }]))
  for (const r of rows) {
    if (!r.proposal) continue
    const b = buckets[bucket(r.proposal.confidence)]
    b.n++
    if (exactOf(r)) b.exact++
  }
  const accepted = rows.filter((r) => r.proposal && r.proposal.confidence >= minConfidence)
  return {
    n,
    exact: share(rows.filter(exactOf).length),
    top: share(rows.filter((r) => r.proposal && topLevel(r.proposal.path) === topLevel(r.truth.path)).length),
    recall: share(rows.filter((r) => r.candidates.includes(r.truth.collection_id)).length),
    buckets,
    coverage: share(accepted.length),
    acceptedExact: share(accepted.filter(exactOf).length, accepted.length),
    secondsPerItem: share(rows.reduce((s, r) => s + r.seconds, 0)),
    errors: rows.filter((r) => r.error).length,
  }
}
