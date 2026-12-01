// Embeddings from a local Ollama (https://github.com/ollama/ollama/blob/main/docs/api.md).

import { EMBED_MODEL } from './embedding-store.js'
import { readJson } from './http.js'

const HOST = 'http://localhost:11434'

/**
 * Per-attempt timeouts. Measured on 2026-11-29 over pending mirror texts: median 58 ms, p90 97 ms,
 * but ~1 in 80 requests stalls until cut (Ollama itself errors only after ~150 s). Short early
 * cuts make a stall cost 5 s; the long last attempt still covers a slow model load.
 */
const TIMEOUTS_MS = [5000, 5000, 60000]

/**
 * Vectors for `texts`, in order. One text per request, one request at a time: on Ollama 0.40.19,
 * bge-m3 drops multi-input batches ("wsarecv: connection forcibly closed", 2 of 10 batches of 8
 * succeed) and, more rarely, concurrent requests; single sequential requests did 40/40 at ~46 ms.
 * The same happens with qwen3-embedding and with OLLAMA_NUM_PARALLEL=1: it is Ollama, not the
 * model. Each request gets one attempt per entry of `timeoutsMs`.
 */
export async function ollamaEmbed(texts, { model = EMBED_MODEL, host = HOST, retryDelayMs = 500, timeoutsMs = TIMEOUTS_MS } = {}) {
  const out = []
  for (const text of texts) out.push(await embedOne(text, { model, host, retryDelayMs, timeoutsMs }))
  return out
}

async function embedOne(text, { model, host, retryDelayMs, timeoutsMs }) {
  let lastError
  for (const [attempt, timeoutMs] of timeoutsMs.entries()) {
    if (attempt) await new Promise((r) => setTimeout(r, retryDelayMs))
    try {
      const res = await fetch(`${host}/api/embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, input: [text] }),
        signal: AbortSignal.timeout(timeoutMs),
      })
      const body = await readJson(res, 'Ollama /api/embed')
      if (!res.ok || !Array.isArray(body.embeddings) || body.embeddings.length !== 1) throw new Error(`Ollama /api/embed: ${body.error ?? res.status}`)
      return body.embeddings[0]
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

/** Throws an Error whose message is the fix, when Ollama is down or `model` is not pulled. */
export async function ollamaCheck(model = EMBED_MODEL, { host = HOST, checkTimeoutMs = 10000 } = {}) {
  let body
  try {
    body = await readJson(await fetch(`${host}/api/tags`, { signal: AbortSignal.timeout(checkTimeoutMs) }), 'Ollama /api/tags')
  } catch {
    throw new Error(`Ollama is not reachable at ${host}. Start Ollama.`)
  }
  const names = (body.models ?? []).map((m) => m.name)
  if (!names.some((n) => n === model || n.startsWith(`${model}:`))) {
    throw new Error(`Model ${model} is not pulled. Run: ollama pull ${model}`)
  }
}
