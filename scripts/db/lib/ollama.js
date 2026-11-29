// Embeddings from a local Ollama (https://github.com/ollama/ollama/blob/main/docs/api.md).

import { EMBED_MODEL } from './embedding-store.js'

const HOST = 'http://localhost:11434'

const ATTEMPTS = 3

/**
 * Vectors for `texts`, in order. One text per request, one request at a time: on Ollama 0.40.19,
 * bge-m3 drops multi-input batches ("wsarecv: connection forcibly closed", 2 of 10 batches of 8
 * succeed) and, more rarely, concurrent requests; single sequential requests did 40/40 at ~46 ms.
 * Each request is retried up to ATTEMPTS times in all. A dropped request can also stall about
 * 150 s before Ollama reports it (normal ones take < 6 s), so each attempt is cut at timeoutMs.
 */
export async function ollamaEmbed(texts, { model = EMBED_MODEL, host = HOST, retryDelayMs = 500, timeoutMs = 30000 } = {}) {
  const out = []
  for (const text of texts) out.push(await embedOne(text, { model, host, retryDelayMs, timeoutMs }))
  return out
}

async function embedOne(text, { model, host, retryDelayMs, timeoutMs }) {
  let lastError
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, retryDelayMs))
    try {
      const res = await fetch(`${host}/api/embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, input: [text] }),
        signal: AbortSignal.timeout(timeoutMs),
      })
      const body = await res.json()
      if (!res.ok || !Array.isArray(body.embeddings) || body.embeddings.length !== 1) throw new Error(`Ollama /api/embed: ${body.error ?? res.status}`)
      return body.embeddings[0]
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

/** Throws an Error whose message is the fix, when Ollama is down or `model` is not pulled. */
export async function ollamaCheck(model = EMBED_MODEL, { host = HOST } = {}) {
  let body
  try {
    body = await (await fetch(`${host}/api/tags`)).json()
  } catch {
    throw new Error(`Ollama is not reachable at ${host}. Start Ollama.`)
  }
  const names = (body.models ?? []).map((m) => m.name)
  if (!names.some((n) => n === model || n.startsWith(`${model}:`))) {
    throw new Error(`Model ${model} is not pulled. Run: ollama pull ${model}`)
  }
}
