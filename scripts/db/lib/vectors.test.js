import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toBlob, fromBlob, normalize, buildIndex, topK } from './vectors.js'

test('fromBlob(toBlob(v)) round-trips a Float32Array', () => {
  const v = new Float32Array([0.5, -1, 3])
  assert.deepEqual(fromBlob(toBlob(v)), v)
})

test('fromBlob copies, so later writes to the source do not leak in', () => {
  const blob = toBlob(new Float32Array([1, 2]))
  const v = fromBlob(blob)
  blob.fill(0)
  assert.deepEqual(v, new Float32Array([1, 2]))
})

test('normalize scales to unit length and leaves a zero vector at zero', () => {
  const v = normalize([3, 4])
  assert.ok(Math.abs(v[0] - 0.6) < 1e-6 && Math.abs(v[1] - 0.8) < 1e-6)
  assert.deepEqual(normalize([0, 0]), new Float32Array([0, 0]))
})

const index = buildIndex([
  { id: 1, vec: normalize([1, 0]) },
  { id: 2, vec: normalize([0.9, 0.1]) },
  { id: 3, vec: normalize([0, 1]) },
  { id: 4, vec: normalize([-1, 0]) },
])

test('buildIndex records ids and dims', () => {
  assert.deepEqual(index.ids, [1, 2, 3, 4])
  assert.equal(index.dims, 2)
  assert.equal(index.matrix.length, 8)
})

test('topK returns the most similar ids, best first, capped at k', () => {
  const got = topK(index, normalize([1, 0]), 3)
  assert.deepEqual(got.map((r) => r.id), [1, 2, 3])
  assert.ok(got[0].sim > got[1].sim && got[1].sim > got[2].sim)
})

test('topK skips ids the accept function rejects', () => {
  const got = topK(index, normalize([1, 0]), 2, (id) => id !== 1)
  assert.deepEqual(got.map((r) => r.id), [2, 3])
})
