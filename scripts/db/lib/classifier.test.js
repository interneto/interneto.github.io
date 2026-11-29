import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { writeRaindropDb } from './raindrop-db.js'
import { validatePlan } from './push-plan.js'
import { buildIndex, normalize } from './vectors.js'
import { neighbours, vote, candidateOptions, decisionState, findDuplicates, githubRepoHint, buildPlan } from './classifier.js'
import { decide } from './ollaya.js'

const bm = (id, collection_id, path, extra = {}) => ({ id, title: `T${id}`, link: `https://${id}.dev`, domain: `${id}.dev`, excerpt: '', note: '', created: '', collection_id, path, ...extra })
const n = (b, sim) => ({ b, sim })

test('neighbours returns the k most similar accepted bookmarks with their records', () => {
  const books = [bm(1, 10, 'A'), bm(2, 10, 'A'), bm(3, 11, 'B')]
  const index = buildIndex([{ id: 1, vec: normalize([1, 0]) }, { id: 2, vec: normalize([0.8, 0.2]) }, { id: 3, vec: normalize([0, 1]) }])
  const got = neighbours(index, new Map(books.map((b) => [b.id, b])), normalize([1, 0]), { k: 2, accept: (id) => id !== 1 })
  assert.deepEqual(got.map((x) => x.b.id), [2, 3])
})

test('vote sums similarity per folder; confidence is the winner share', () => {
  const v = vote([n(bm(1, 10, 'A'), 0.9), n(bm(2, 10, 'A'), 0.8), n(bm(3, 11, 'B'), 0.5)])
  assert.equal(v.proposal.collection_id, 10)
  assert.ok(Math.abs(v.proposal.confidence - 1.7 / 2.2) < 1e-9)
  assert.deepEqual(v.scores.map((s) => s.collection_id), [10, 11])
})

test('vote has no proposal without neighbours, or when every similarity is zero or negative', () => {
  assert.equal(vote([]).proposal, null)
  assert.equal(vote([n(bm(1, 10, 'A'), -0.2), n(bm(2, 11, 'B'), 0)]).proposal, null)
})

test('vote over a single folder gives confidence 1', () => {
  assert.equal(vote([n(bm(1, 10, 'A'), 0.4), n(bm(2, 10, 'A'), 0.3)]).proposal.confidence, 1)
})

test('candidateOptions caps at 5, shortens Apps & Services paths, describes with neighbour titles', () => {
  const nbrs = []
  for (let c = 0; c < 7; c++) nbrs.push(n(bm(c, 100 + c, c === 0 ? 'Apps & Services / Gaming / Puzzle' : `Saved / Content / F${c}`, { title: `Title ${c}` }), 1 - c / 10))
  nbrs.push(n(bm(50, 100, 'Apps & Services / Gaming / Puzzle', { title: 'x'.repeat(80) }), 0.95))
  const opts = candidateOptions(vote(nbrs).scores, nbrs)
  assert.equal(opts.length, 5)
  assert.equal(opts[0].label, 'Gaming > Puzzle')
  assert.equal(opts[0].collection_id, 100)
  assert.equal(opts[0].description, `Title 0; ${'x'.repeat(60)}`)
  assert.equal(opts[1].label, 'Saved > Content > F1')
})

test('decisionState is title (domain). excerpt note, with the excerpt cut to 400 chars', () => {
  assert.equal(decisionState(bm(1, 0, '', { title: 'Lollop', domain: 'lollop.io', excerpt: 'Roll up walls', note: 'fun' })), 'Lollop (lollop.io). Roll up walls fun')
  assert.equal(decisionState(bm(1, 0, '', { title: 'X', domain: 'x.io', excerpt: 'e'.repeat(500) })).length, 'X (x.io). '.length + 400)
})

test('findDuplicates returns other bookmarks with the same link, never the bookmark itself', () => {
  const a = bm(1, 10, 'A', { link: 'https://same' })
  const all = [a, bm(2, 11, 'B', { link: 'https://same' }), bm(3, 11, 'B')]
  assert.deepEqual(findDuplicates(a, all).map((b) => b.id), [2])
})

test('githubRepoHint finds the app page by a Source-code note, then by title or domain', () => {
  const repo = bm(1, -1, 'Unsorted', { link: 'https://github.com/Fourques/Takeboard', domain: 'github.com' })
  const byNote = bm(2, 10, 'A', { note: 'Source-code: https://github.com/fourques/takeboard' })
  const byTitle = bm(3, 10, 'A', { title: 'TakeBoard — AI canvas', domain: 'fourques.github.io' })
  assert.equal(githubRepoHint(repo, [repo, byTitle, byNote]).id, 2)
  assert.equal(githubRepoHint(repo, [repo, byTitle]).id, 3)
  const otherRepo = bm(4, 10, 'A', { title: 'Takeboard fork', link: 'https://github.com/x/Takeboard', domain: 'github.com' })
  assert.equal(githubRepoHint(repo, [repo, otherRepo]), null)
})

test('githubRepoHint ignores non-repo links and repo names under 4 chars', () => {
  assert.equal(githubRepoHint(bm(1, -1, 'Unsorted', { link: 'https://example.com/a/b' }), [bm(2, 10, 'A', { title: 'b' })]), null)
  assert.equal(githubRepoHint(bm(1, -1, 'Unsorted', { link: 'https://github.com/a/vim' }), [bm(2, 10, 'A', { title: 'vim tips' })]), null)
})

test('buildPlan groups confident proposals by folder and leaves the rest', () => {
  const { plan, left } = buildPlan([
    { bookmark_id: 2, collection_id: 10, confidence: 0.5 },
    { bookmark_id: 1, collection_id: 10, confidence: 0.8 },
    { bookmark_id: 3, collection_id: 11, confidence: 0.2 },
    { bookmark_id: 4, collection_id: null, confidence: 0 },
  ], 0.3)
  assert.deepEqual(plan, [{ bookmark_ids: [1, 2], collection_id: 10 }])
  assert.deepEqual(left.map((p) => p.bookmark_id), [3, 4])

  const odd = buildPlan([{ bookmark_id: 5, collection_id: 10, confidence: undefined }, { bookmark_id: 6, collection_id: 10, confidence: NaN }], 0.3)
  assert.deepEqual(odd.plan, [], 'a missing or NaN confidence never enters the plan')
  assert.equal(odd.left.length, 2)

  const db = new DatabaseSync(':memory:')
  writeRaindropDb(db, {
    collections: [{ _id: 10, title: 'A' }, { _id: 11, title: 'B' }],
    raindrops: [1, 2, 3, 4].map((id) => ({ _id: id, link: `https://${id}.dev`, title: `T${id}`, collection: { $id: -1 } })),
  })
  assert.deepEqual(validatePlan(db, plan).errors, [])
})

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

test('decide refuses fewer than 2 options', async () => {
  await assert.rejects(decide({ state: 's', options: [{ label: 'A', description: 'a' }] }), /at least 2 options/)
})

test('decide sends the verified /api/decide shape and maps the answer', async () => {
  let sent
  globalThis.fetch = async (url, init) => {
    sent = { url, body: JSON.parse(init.body) }
    return { ok: true, status: 200, json: async () => ({ answers: { folder: { type: 'choice', choice: 'Gaming > Puzzle', confidence: 0.98, probabilities: { 'Gaming > Puzzle': 0.99, 'Dev': 0.01 } } } }) }
  }
  const got = await decide({ state: 'Lollop (lollop.io).', options: [{ label: 'Gaming > Puzzle', description: 'puzzle games' }, { label: 'Dev', description: 'code' }] })
  assert.equal(sent.url, 'http://localhost:11435/api/decide')
  assert.equal(sent.body.model, 'pplx-decider')
  assert.deepEqual(sent.body.state, { bookmark: 'Lollop (lollop.io).' })
  assert.equal(sent.body.questions.folder.type, 'choice')
  assert.match(sent.body.questions.folder.instructions, /`bookmark`/)
  assert.deepEqual(sent.body.questions.folder.criteria, { 'Gaming > Puzzle': 'puzzle games', Dev: 'code' })
  assert.equal(sent.body.keep_alive, '30m')
  assert.deepEqual(got, { label: 'Gaming > Puzzle', confidence: 0.98, probabilities: { 'Gaming > Puzzle': 0.99, Dev: 0.01 } })
})
