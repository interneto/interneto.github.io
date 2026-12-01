// Classifier core: nearest filed neighbours -> folder vote (method 1) -> candidate options for
// pplx-decider (method 2) -> a db:push plan. Pure functions; the CLI lives in classify.js.

import { topK } from './vectors.js'

export const K = 20
export const CANDIDATES = 5

/** The k most similar accepted bookmarks, best first, as { b, sim }. */
export function neighbours(index, byId, query, { k = K, accept = () => true } = {}) {
  return topK(index, query, k, (id) => byId.has(id) && accept(id)).map(({ id, sim }) => ({ b: byId.get(id), sim }))
}

/** Similarity-weighted folder vote. proposal is null without usable neighbours. */
export function vote(nbrs) {
  const byCollection = new Map()
  for (const { b, sim } of nbrs) {
    const s = byCollection.get(b.collection_id) ?? { collection_id: b.collection_id, path: b.path, score: 0 }
    s.score += Math.max(0, sim)
    byCollection.set(b.collection_id, s)
  }
  const scores = [...byCollection.values()].sort((a, b) => b.score - a.score)
  const total = scores.reduce((sum, s) => sum + s.score, 0)
  if (!scores.length || total <= 0) return { scores, proposal: null }
  const top = scores[0]
  return { scores, proposal: { collection_id: top.collection_id, path: top.path, confidence: top.score / total } }
}

const cut = (s, n) => (s.length > n ? s.slice(0, n) : s)

/** The decider's options: the top-scored folders, labelled by path, described by neighbour titles. */
export function candidateOptions(scores, nbrs, n = CANDIDATES) {
  return scores.slice(0, n).map((s) => {
    const parts = s.path.split(' / ')
    const label = (parts[0] === 'Apps & Services' && parts.length > 1 ? parts.slice(1) : parts).join(' > ')
    const titles = nbrs.filter((x) => x.b.collection_id === s.collection_id).slice(0, 3).map((x) => cut(x.b.title, 60))
    return { label, collection_id: s.collection_id, description: titles.join('; ') }
  })
}

/** What the decider reads about a bookmark. */
export function decisionState(b) {
  return `${b.title} (${b.domain}). ${cut(b.excerpt, 400)} ${b.note}`.trim()
}

export function findDuplicates(b, all) {
  return all.filter((x) => x.id !== b.id && x.link === b.link)
}

const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const siteName = (domain) => domain.replace(/^www\./i, '').split('.').at(-2) ?? ''
const citesRepo = (note, ownerRepo) => {
  const text = note.toLowerCase()
  const key = `github.com/${ownerRepo}`
  for (let at = text.indexOf(key); at >= 0; at = text.indexOf(key, at + 1)) {
    if (!/^(?:[\w-]|\.(?!git\b)\w)/.test(text.slice(at + key.length))) return true
  }
  return false
}

const REPO = /^https?:\/\/(?:www\.)?github\.com\/([^/?#]+)\/([^/?#]+)/i

/**
 * For a github.com/<owner>/<repo> bookmark, the filed bookmark that is probably the app's own
 * page (RAINDROP-CLEANUP.md, "Source-code repositories"): one whose note cites the repo, else a
 * non-GitHub one named exactly like it: the title up to its first separator, or the site's own
 * name in the domain. null when none or not a repo.
 */
export function githubRepoHint(b, all) {
  const m = REPO.exec(b.link)
  if (!m) return null
  const owner = m[1].toLowerCase()
  const repo = m[2].replace(/\.git$/i, '').toLowerCase()
  const others = all.filter((x) => x.id !== b.id)
  const cited = others.find((x) => citesRepo(x.note, `${owner}/${repo}`))
  if (cited) return cited
  if (repo.length < 4) return null
  const name = plain(repo)
  return others.find((x) => !REPO.test(x.link) && x.domain.toLowerCase() !== 'github.com'
    && (plain(x.title.split(/\s*[:|·–—]\s*|\s-\s|,\s/)[0]) === name || plain(siteName(x.domain)) === name)) ?? null
}

/** Proposals at or above minConfidence become one move per folder; the rest stay in Unsorted. */
export function buildPlan(proposals, minConfidence) {
  const groups = new Map()
  const left = []
  for (const p of proposals) {
    // `!(x >= min)` also leaves out a missing or NaN confidence, which `x < min` would let in.
    if (p.collection_id == null || !(p.confidence >= minConfidence)) {
      left.push(p)
      continue
    }
    if (!groups.has(p.collection_id)) groups.set(p.collection_id, [])
    groups.get(p.collection_id).push(p.bookmark_id)
  }
  const plan = [...groups].map(([collection_id, ids]) => ({ bookmark_ids: ids.sort((a, b) => a - b), collection_id }))
  return { plan, left }
}
