import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildIndex, normalize } from './vectors.js'
import { classifyAll, renderReport, resolveMethod, writeProposals } from './classify-run.js'

const bm = (id, collection_id, path, extra = {}) => ({ id, title: `T${id}`, link: `https://${id}.dev`, domain: `${id}.dev`, excerpt: '', note: '', created: '', collection_id, path, ...extra })
const PUZZLE = 'Apps & Services / Gaming / Puzzle'
const LIB = 'Apps & Services / Development / Library'
const REVIEW = 'REVIEW / Old'

// Filed: 1-3 puzzle-ish, 4-5 library-ish, 6 in REVIEW (very close to everything), 7 alone-in-folder.
// Targets (Unsorted): 101 puzzle-ish, 102 between puzzle and library, 103 only near 7.
const bookmarks = [
  bm(1, 10, PUZZLE), bm(2, 10, PUZZLE), bm(3, 10, PUZZLE),
  bm(4, 11, LIB), bm(5, 11, LIB),
  bm(6, 77312734, REVIEW),
  bm(7, 12, 'Saved / Lonely'),
  bm(101, -1, 'Unsorted', { title: 'New puzzle' }),
  bm(102, -1, 'Unsorted', { title: 'Between' }),
  bm(103, -1, 'Unsorted', { title: 'Lonely one', link: 'https://7.dev' }),
]
const vecs = {
  1: [1, 0, 0], 2: [0.95, 0.05, 0], 3: [0.9, 0.1, 0], 4: [0, 1, 0], 5: [0.1, 0.9, 0], 6: [0.97, 0.03, 0], 7: [0, 0, 1],
  101: [1, 0.02, 0], 102: [0.6, 0.55, 0], 103: [0, 0, 1],
}
const index = buildIndex(Object.entries(vecs).map(([id, v]) => ({ id: Number(id), vec: normalize(v) })))
const byId = new Map(bookmarks.map((b) => [b.id, b]))
const eligible = (id) => { const b = byId.get(id); return b.collection_id !== -1 && b.collection_id !== 77312734 }
const acceptFor = (t) => (id) => id !== t.id && eligible(id)
const targets = bookmarks.filter((b) => b.collection_id === -1)

function stubDecide(pickIndex = 0) {
  const calls = []
  const decide = async ({ state, options }) => {
    calls.push({ state, options })
    return { label: options[pickIndex].label, confidence: 0.9, probabilities: {} }
  }
  return { decide, calls }
}

test('neighbours come only from eligible bookmarks, never the target or REVIEW', async () => {
  const [r] = await classifyAll({ bookmarks, index, targets: [byId.get(101)], method: 'vote', acceptFor, k: 5 })
  const ids = r.nbrs.map((x) => x.b.id)
  assert.ok(!ids.includes(101) && !ids.includes(6), ids.join(','))
  assert.equal(r.chosen.collection_id, 10)
})

test('vote never calls the decider; decider is called once per target with 2+ options', async () => {
  const s = stubDecide()
  await classifyAll({ bookmarks, index, targets, method: 'vote', decide: s.decide, acceptFor, k: 5 })
  assert.equal(s.calls.length, 0)
  const s2 = stubDecide()
  const results = await classifyAll({ bookmarks, index, targets, method: 'decider', decide: s2.decide, acceptFor, k: 5 })
  const multi = results.filter((r) => r.options.length >= 2).length
  assert.equal(s2.calls.length, multi)
  assert.ok(multi >= 1)
})

test('repo hints come only from eligible bookmarks', async () => {
  const repo = bm(101, -1, 'Unsorted', { title: 'New puzzle', link: 'https://github.com/x/puzzler', domain: 'github.com' })
  const inReview = bm(6, 77312734, REVIEW, { title: 'Puzzler' })
  const [r] = await classifyAll({ bookmarks: [repo, inReview], index, targets: [repo], method: 'vote', acceptFor })
  assert.equal(r.repoHint, null)
})

test('an item that is not in the index is not reported as having no neighbours', async () => {
  const lost = bm(999, -1, 'Unsorted', { title: 'Lost' })
  const results = await classifyAll({ bookmarks: [...bookmarks, lost], index, targets: [lost], method: 'vote', acceptFor })
  const md = renderReport(results, { minConfidence: 0.4, method: 'vote', date: '2026-12-01' })
  assert.match(md, /Left in Unsorted \(not embedded\)/)
  assert.doesNotMatch(md, /no neighbours/)
})

test('each result records the time its own decider call took', async () => {
  const slow = async ({ options }) => { await new Promise((r) => setTimeout(r, 30)); return { label: options[0].label, confidence: 0.9 } }
  const results = await classifyAll({ bookmarks, index, targets, method: 'decider', decide: slow, acceptFor, k: 5 })
  for (const r of results) {
    if (r.options.length >= 2) assert.ok(r.decideSeconds >= 0.025 && r.decideSeconds <= r.seconds, String(r.decideSeconds))
    else assert.equal(r.decideSeconds, 0)
  }
})

test('a target whose neighbours sit in one folder skips the decider', async () => {
  const s = stubDecide()
  const [r] = await classifyAll({ bookmarks, index, targets: [byId.get(103)], method: 'decider', decide: s.decide, acceptFor, k: 1 })
  assert.equal(s.calls.length, 0)
  assert.equal(r.options.length, 1)
  assert.equal(r.chosen.collection_id, 12)
  assert.equal(r.decision.confidence, r.vote.proposal.confidence)
})

test('duplicates are reported', async () => {
  const [r] = await classifyAll({ bookmarks, index, targets: [byId.get(103)], method: 'vote', acceptFor, k: 1 })
  assert.deepEqual(r.duplicates.map((b) => b.id), [7])
})

test('the report flags disagreement, low confidence and duplicates, and never shows !nfo', async () => {
  const s = stubDecide(1) // always pick the second-best folder
  const withNfo = [...bookmarks, bm(900, 55, '!nfo / Secret', { title: 'Hidden thing' })]
  const results = await classifyAll({ bookmarks: withNfo.filter((b) => !b.path.startsWith('!nfo')), index, targets, method: 'decider', decide: s.decide, acceptFor, k: 5 })
  results[0].chosen = { ...results[0].chosen, confidence: 0.1 }
  const md = renderReport(results, { minConfidence: 0.3, method: 'decider', date: '2026-11-29' })
  assert.match(md, /methods disagree/)
  assert.match(md, /Left in Unsorted \(confidence < 0\.3\)/)
  assert.match(md, /duplicate of 7/i)
  assert.doesNotMatch(md, /!nfo|Hidden thing/)
})

test('writeProposals writes report and plan, and removes a same-day plan when the new one is empty', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proposals-'))
  const first = writeProposals(dir, '2026-11-29', [{ bookmark_ids: [1], collection_id: 10 }], '# report 1')
  assert.equal(fs.readFileSync(first.planPath, 'utf8').trim(), JSON.stringify([{ bookmark_ids: [1], collection_id: 10 }], null, 2))
  const second = writeProposals(dir, '2026-11-29', [], '# report 2')
  assert.equal(second.planPath, null)
  assert.equal(fs.existsSync(first.planPath), false, 'the stale plan is gone')
  assert.equal(fs.readFileSync(second.reportPath, 'utf8'), '# report 2')
  fs.rmSync(dir, { recursive: true })
})

test('resolveMethod falls back to vote with a warning when Ollaya is not ready', async () => {
  assert.deepEqual(await resolveMethod('vote', async () => { throw new Error('x') }), { method: 'vote' })
  assert.deepEqual(await resolveMethod('decider', async () => {}), { method: 'decider' })
  const r = await resolveMethod('decider', async () => { throw new Error('Ollaya is not running. Start it: ollaya serve') })
  assert.equal(r.method, 'vote')
  assert.match(r.warning, /Ollaya is not running.*using the neighbour vote/)
})
