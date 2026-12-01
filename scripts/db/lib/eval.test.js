import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sampleRandom, sampleRecent, leaveOneOutAccept, bucket, metrics } from './eval.js'

const items = Array.from({ length: 50 }, (_, i) => ({ id: i, created: `2026-01-${String((i % 28) + 1).padStart(2, '0')}T00:00:${String(i).padStart(2, '0')}Z` }))

test('sampleRandom is reproducible per seed, never repeats, and caps at the population', () => {
  const a = sampleRandom(items, 10, 1).map((x) => x.id)
  assert.deepEqual(sampleRandom(items, 10, 1).map((x) => x.id), a)
  assert.notDeepEqual(sampleRandom(items, 10, 2).map((x) => x.id), a)
  assert.equal(new Set(a).size, 10)
  assert.equal(sampleRandom(items, 500, 1).length, 50)
  assert.equal(items.length, 50, 'the input is not modified')
})

test('sampleRecent takes the newest by created', () => {
  const got = sampleRecent([{ id: 1, created: '2026-01-01' }, { id: 2, created: '2026-03-01' }, { id: 3, created: '2026-02-01' }], 2)
  assert.deepEqual(got.map((x) => x.id), [2, 3])
})

test('leaveOneOutAccept rejects the target and same-link duplicates', () => {
  const byLink = new Map([['https://a', [1, 2]], ['https://b', [3]]])
  const accept = leaveOneOutAccept({ id: 1, link: 'https://a' }, byLink, () => true)
  assert.equal(accept(1), false)
  assert.equal(accept(2), false)
  assert.equal(accept(3), true)
  assert.equal(leaveOneOutAccept({ id: 3, link: 'https://b' }, byLink, (id) => id !== 1)(1), false)
})

test('bucket edges', () => {
  assert.equal(bucket(0.95), '≥0.9')
  assert.equal(bucket(0.9), '≥0.9')
  assert.equal(bucket(0.7), '0.7–0.9')
  assert.equal(bucket(0.5), '0.5–0.7')
  assert.equal(bucket(0.3), '0.3–0.5')
  assert.equal(bucket(0.29), '<0.3')
})

test('metrics: exact, top level, recall, buckets, coverage; a null proposal is wrong and not covered', () => {
  const P = 'Apps & Services / Gaming / Puzzle'
  const A = 'Apps & Services / Gaming / Action'
  const L = 'Apps & Services / Development / Library'
  const rows = [
    { truth: { collection_id: 1, path: P }, proposal: { collection_id: 1, path: P, confidence: 0.95 }, candidates: [1, 2], seconds: 1 },
    { truth: { collection_id: 1, path: P }, proposal: { collection_id: 2, path: A, confidence: 0.6 }, candidates: [2, 1], seconds: 1 },
    { truth: { collection_id: 1, path: P }, proposal: { collection_id: 3, path: L, confidence: 0.2 }, candidates: [3], seconds: 2 },
    { truth: { collection_id: 3, path: L }, proposal: null, candidates: [], seconds: 0 },
  ]
  const m = metrics(rows, 0.3)
  assert.equal(m.n, 4)
  assert.equal(m.exact, 0.25)
  assert.equal(m.top, 0.5)
  assert.equal(m.recall, 0.5)
  assert.deepEqual(m.buckets['≥0.9'], { n: 1, exact: 1 })
  assert.deepEqual(m.buckets['0.5–0.7'], { n: 1, exact: 0 })
  assert.deepEqual(m.buckets['<0.3'], { n: 1, exact: 0 })
  assert.equal(m.coverage, 0.5)
  assert.equal(m.acceptedExact, 0.5)
  assert.equal(m.secondsPerItem, 1)
  assert.equal(m.errors, 0)
})

test('metrics counts rows where the method failed, so a decider table blended with vote answers says so', () => {
  const P = 'Apps & Services / Gaming / Puzzle'
  const rows = [
    { truth: { collection_id: 1, path: P }, proposal: { collection_id: 1, path: P, confidence: 0.9 }, candidates: [1], seconds: 1, error: 'Ollaya /api/decide: 500' },
    { truth: { collection_id: 1, path: P }, proposal: { collection_id: 1, path: P, confidence: 0.9 }, candidates: [1], seconds: 1 },
  ]
  assert.equal(metrics(rows, 0.3).errors, 1)
})
