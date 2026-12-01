import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { ollamaEmbed, ollamaCheck } from './ollama.js'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })
const json = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) })

test('ollamaEmbed sends one text per request (Ollama 0.40.19 bge-m3 drops multi-input batches) and keeps order', async () => {
  const sent = []
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body)
    sent.push({ url, body })
    return json(200, { embeddings: [[body.input[0].length]] })
  }
  assert.deepEqual(await ollamaEmbed(['a', 'bb'], { model: 'bge-m3', retryDelayMs: 0 }), [[1], [2]])
  assert.equal(sent[0].url, 'http://localhost:11434/api/embed')
  assert.deepEqual(sent.map((s) => s.body), [{ model: 'bge-m3', input: ['a'] }, { model: 'bge-m3', input: ['bb'] }])
})

test('ollamaEmbed retries a dropped request up to 3 attempts in all', async () => {
  let n = 0
  globalThis.fetch = async () => (++n < 3 ? json(400, { error: 'wsarecv: connection forcibly closed' }) : json(200, { embeddings: [[1]] }))
  assert.deepEqual(await ollamaEmbed(['a'], { retryDelayMs: 0 }), [[1]])
  assert.equal(n, 3)
})

test('ollamaEmbed aborts a request that hangs past timeoutMs and retries it (Ollama can stall 150 s before erroring)', async () => {
  let n = 0
  let aborted = false
  globalThis.fetch = async (url, init) => {
    if (++n === 1) {
      return new Promise((resolve, reject) => {
        const fallback = setTimeout(() => resolve(json(200, { embeddings: [['hung']] })), 300)
        init?.signal?.addEventListener('abort', () => { clearTimeout(fallback); aborted = true; reject(init.signal.reason) })
      })
    }
    return json(200, { embeddings: [[7]] })
  }
  assert.deepEqual(await ollamaEmbed(['a'], { retryDelayMs: 0, timeoutsMs: [50, 50, 50] }), [[7]])
  assert.equal(aborted, true)
  assert.equal(n, 2)
})

test('ollamaEmbed cuts early attempts short but gives the last one a long timeout (stalls cost 5 s, slow loads still pass)', async () => {
  let n = 0
  globalThis.fetch = async (url, init) => {
    n++
    return new Promise((resolve, reject) => {
      const done = setTimeout(() => resolve(json(200, { embeddings: [[n]] })), 120)
      init?.signal?.addEventListener('abort', () => { clearTimeout(done); reject(init.signal.reason) })
    })
  }
  assert.deepEqual(await ollamaEmbed(['a'], { retryDelayMs: 0, timeoutsMs: [30, 30, 1000] }), [[3]])
  assert.equal(n, 3)
})

test('ollamaEmbed gives up after the third attempt', async () => {
  let n = 0
  globalThis.fetch = async () => { n++; return json(500, { error: 'boom' }) }
  await assert.rejects(ollamaEmbed(['a'], { retryDelayMs: 0 }), /boom/)
  assert.equal(n, 3)
})

test('ollamaCheck names the fix when Ollama is down or the model is missing', async () => {
  globalThis.fetch = async () => { throw new TypeError('fetch failed') }
  await assert.rejects(ollamaCheck('bge-m3'), /Ollama is not reachable at http:\/\/localhost:11434\. Start Ollama\./)
  globalThis.fetch = async () => json(200, { models: [{ name: 'gemma4:latest' }] })
  await assert.rejects(ollamaCheck('bge-m3'), /Model bge-m3 is not pulled\. Run: ollama pull bge-m3/)
  globalThis.fetch = async () => json(200, { models: [{ name: 'bge-m3:latest' }] })
  await ollamaCheck('bge-m3')
})

test('a hung ollamaCheck and a non-JSON embed answer end in readable errors', async () => {
  globalThis.fetch = (url, init) => new Promise((resolve, reject) => {
    const late = setTimeout(() => resolve(json(200, { models: [{ name: 'bge-m3:latest' }] })), 400)
    init?.signal?.addEventListener('abort', () => { clearTimeout(late); reject(init.signal.reason) })
  })
  await assert.rejects(ollamaCheck('bge-m3', { checkTimeoutMs: 20 }), /Ollama is not reachable/)
  globalThis.fetch = async () => ({ ok: false, status: 502, text: async () => '<html>' })
  await assert.rejects(ollamaEmbed(['a'], { retryDelayMs: 0 }), /502.*not JSON/)
})
