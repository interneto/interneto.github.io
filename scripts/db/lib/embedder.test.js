import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { llamaEmbed, llamaReady } from './llama-server.js'
import { pickEmbedder } from './embedder.js'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })
const json = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) })

test('llamaEmbed posts the whole batch to /v1/embeddings and returns vectors in input order', async () => {
  let sent
  globalThis.fetch = async (url, init) => {
    sent = { url, body: JSON.parse(init.body) }
    return json(200, { data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }] })
  }
  assert.deepEqual(await llamaEmbed(['a', 'b']), [[1], [2]])
  assert.equal(sent.url, 'http://127.0.0.1:8090/v1/embeddings')
  assert.deepEqual(sent.body, { input: ['a', 'b'] })
})

test('llamaEmbed throws on an error response or a short answer', async () => {
  globalThis.fetch = async () => json(500, { error: { message: 'boom' } })
  await assert.rejects(llamaEmbed(['a']), /boom/)
  globalThis.fetch = async () => json(200, { data: [{ index: 0, embedding: [1] }] })
  await assert.rejects(llamaEmbed(['a', 'b']), /1 vectors for 2 texts/)
})

test('llamaReady is true only when /health says ok', async () => {
  globalThis.fetch = async (url) => (url.endsWith('/health') ? json(200, { status: 'ok' }) : json(404, {}))
  assert.equal(await llamaReady(), true)
  globalThis.fetch = async () => json(503, { status: 'loading model' })
  assert.equal(await llamaReady(), false)
  globalThis.fetch = async () => { throw new TypeError('fetch failed') }
  assert.equal(await llamaReady(), false)
})

test('pickEmbedder prefers llama-server when it is up', async () => {
  globalThis.fetch = async (url) => (url.endsWith('/health') ? json(200, { status: 'ok' }) : json(200, { data: [{ index: 0, embedding: [5] }] }))
  const e = await pickEmbedder()
  assert.equal(e.name, 'llama-server')
  assert.deepEqual(await e.embed(['a']), [[5]])
})

test('llama-server: a failed batch falls back to one text at a time; a text that still fails becomes null', async () => {
  globalThis.fetch = async (url, init) => {
    if (url.endsWith('/health')) return json(200, { status: 'ok' })
    const { input } = JSON.parse(init.body)
    if (input.length > 1) return json(500, { error: { message: 'batch broke' } })
    return input[0] === 'bad' ? json(500, { error: { message: 'bad text' } }) : json(200, { data: [{ index: 0, embedding: [input[0].length] }] })
  }
  const e = await pickEmbedder()
  assert.deepEqual(await e.embed(['a', 'bad', 'ccc']), [[1], null, [3]])
})

test('pickEmbedder falls back to Ollama, one text per request, a failing text becomes null', async () => {
  globalThis.fetch = async (url, init) => {
    if (url.startsWith('http://127.0.0.1:8090')) throw new TypeError('fetch failed')
    if (url.endsWith('/api/tags')) return json(200, { models: [{ name: 'bge-m3:latest' }] })
    const { input } = JSON.parse(init.body)
    return input[0] === 'bad' ? json(500, { error: 'dropped' }) : json(200, { embeddings: [[input[0].length]] })
  }
  const e = await pickEmbedder({ ollamaOptions: { retryDelayMs: 0 } })
  assert.equal(e.name, 'ollama')
  assert.deepEqual(await e.embed(['a', 'bad']), [[1], null])
})

test('llama-server going away mid-run throws with the fix instead of skipping every text', async () => {
  let up = true
  globalThis.fetch = async (url, init) => {
    if (url.endsWith('/health')) return up ? json(200, { status: 'ok' }) : json(503, { status: 'error' })
    if (!up) throw new TypeError('fetch failed')
    const { input } = JSON.parse(init.body)
    return json(200, { data: input.map((t, index) => ({ index, embedding: [t.length] })) })
  }
  const e = await pickEmbedder()
  assert.deepEqual(await e.embed(['a']), [[1]])
  up = false
  await assert.rejects(e.embed(['a', 'b', 'c']), /llama-server stopped answering/)
})

test('Ollama going away mid-run throws with the fix after a few consecutive failures', async () => {
  let up = true
  let calls = 0
  globalThis.fetch = async (url, init) => {
    if (url.startsWith('http://127.0.0.1:8090')) throw new TypeError('fetch failed')
    if (!up) throw new TypeError('fetch failed')
    if (url.endsWith('/api/tags')) return json(200, { models: [{ name: 'bge-m3:latest' }] })
    calls++
    return json(200, { embeddings: [[1]] })
  }
  const e = await pickEmbedder({ ollamaOptions: { retryDelayMs: 0 } })
  up = false
  await assert.rejects(e.embed(Array.from({ length: 50 }, (_, i) => `t${i}`)), /Ollama is not reachable/)
  assert.equal(calls, 0)
})

test('pickEmbedder fails with the fix when neither backend is ready', async () => {
  globalThis.fetch = async () => { throw new TypeError('fetch failed') }
  await assert.rejects(pickEmbedder(), /Ollama is not reachable/)
})

test('llama-server: the one-text-at-a-time fallback uses a short timeout', async () => {
  globalThis.fetch = (url, init) => {
    if (url.endsWith('/health')) return Promise.resolve(json(200, { status: 'ok' }))
    const { input } = JSON.parse(init.body)
    if (input.length > 1) return Promise.resolve(json(500, { error: { message: 'batch broke' } }))
    return new Promise((resolve, reject) => {
      const late = setTimeout(() => resolve(json(200, { data: [{ index: 0, embedding: [1] }] })), 400)
      init.signal.addEventListener('abort', () => { clearTimeout(late); reject(init.signal.reason) })
    })
  }
  const e = await pickEmbedder({ llamaOptions: { singleTimeoutMs: 20 } })
  assert.deepEqual(await e.embed(['a', 'b']), [null, null])
})
