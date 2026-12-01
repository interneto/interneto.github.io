import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseClassifyArgs, parseEvalArgs } from './classify-args.js'

test('db:classify defaults to the neighbour vote at 0.4', () => {
  const a = parseClassifyArgs([], '/out')
  assert.equal(a.method, 'vote')
  assert.equal(a.minConfidence, 0.4)
  assert.equal(a.outDir, '/out')
})

test('db:classify still takes the decider and another threshold, and refuses bad values', () => {
  const a = parseClassifyArgs(['--method', 'decider', '--min-confidence', '0.7'], '/out')
  assert.equal(a.method, 'decider')
  assert.equal(a.minConfidence, 0.7)
  assert.throws(() => parseClassifyArgs(['--method', 'x'], '/out'), /Usage/)
  assert.throws(() => parseClassifyArgs(['--min-confidence', '2'], '/out'), /between 0 and 1/)
  assert.throws(() => parseClassifyArgs(['--nope'], '/out'), /Usage/)
})

test('db:eval measures coverage at the same default threshold', () => {
  assert.deepEqual(parseEvalArgs([]), { n: 300, recent: 100, seed: 1, method: 'both', minConfidence: 0.4 })
  assert.equal(parseEvalArgs(['--n', '5', '--method', 'vote']).n, 5)
  assert.throws(() => parseEvalArgs(['--n', 'x']), /Usage/)
})
