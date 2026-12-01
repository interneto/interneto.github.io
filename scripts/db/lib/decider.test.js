import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { decide, deciderCheck, DECIDER_MODEL } from './decider.js'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })
const raw = (status, text) => ({ ok: status < 400, status, text: async () => text })
const json = (status, body) => raw(status, JSON.stringify(body))
const options = [{ label: 'Gaming > Puzzle', description: 'puzzle games' }, { label: 'Dev', description: '' }]
const answer = { answers: { folder: { choice: 'Gaming > Puzzle', confidence: 0.98, probabilities: { 'Gaming > Puzzle': 0.99, Dev: 0.01 } } } }

test('decide posts a choice question to Ollama /v1/systemone and maps the answer', async () => {
  let sent
  globalThis.fetch = async (url, init) => { sent = { url, body: JSON.parse(init.body) }; return json(200, answer) }
  assert.deepEqual(await decide({ state: 'Lollop', options }), { label: 'Gaming > Puzzle', confidence: 0.98, probabilities: answer.answers.folder.probabilities })
  assert.equal(sent.url, 'http://localhost:11434/v1/systemone')
  assert.equal(sent.body.model, DECIDER_MODEL)
  assert.deepEqual(sent.body.state, { bookmark: 'Lollop' })
  assert.equal(sent.body.questions.folder.type, 'choice')
  assert.deepEqual(sent.body.questions.folder.criteria, { 'Gaming > Puzzle': 'puzzle games', Dev: 'Dev' })
})

test('decide refuses fewer than 2 options', async () => {
  await assert.rejects(decide({ state: 's', options: options.slice(1) }), /at least 2 options/)
})

test('decide retries a dropped connection, then gives up with the server error', async () => {
  let n = 0
  globalThis.fetch = async () => (++n === 1 ? json(500, { error: 'forcibly closed' }) : json(200, answer))
  assert.equal((await decide({ state: 's', options, retryDelayMs: 0 })).label, 'Gaming > Puzzle')
  assert.equal(n, 2)
  globalThis.fetch = async () => json(500, { error: 'forcibly closed' })
  await assert.rejects(decide({ state: 's', options, retryDelayMs: 0 }), /forcibly closed/)
})

test('decide cuts a hung request', async () => {
  globalThis.fetch = (url, init) => new Promise((resolve, reject) => {
    const late = setTimeout(() => resolve(json(200, answer)), 400)
    init.signal?.addEventListener('abort', () => { clearTimeout(late); reject(init.signal.reason) })
  })
  await assert.rejects(decide({ state: 's', options, retryDelayMs: 0, timeoutsMs: [20, 20] }), /timeout/i)
})

test('a non-JSON or confidence-less answer is a readable error', async () => {
  globalThis.fetch = async () => raw(502, '<html>bad gateway</html>')
  await assert.rejects(decide({ state: 's', options, retryDelayMs: 0 }), /502.*not JSON/)
  globalThis.fetch = async () => json(200, { answers: { folder: { choice: 'Dev' } } })
  await assert.rejects(decide({ state: 's', options, retryDelayMs: 0 }), /no confidence/)
})

test('deciderCheck names the fix', async () => {
  globalThis.fetch = async () => { throw new TypeError('fetch failed') }
  await assert.rejects(deciderCheck(), /Ollama is not reachable/)
  globalThis.fetch = async () => json(200, { models: [{ name: 'bge-m3:latest' }, { name: 'kev:latest' }] })
  await assert.rejects(deciderCheck(), /ollama pull kev:4b-q8_0/)
  globalThis.fetch = async () => json(200, { models: [{ name: 'kev:4b-q8_0' }] })
  await deciderCheck()
})
