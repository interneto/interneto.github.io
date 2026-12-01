// Embeddings from llama.cpp's `llama-server --embedding` (OpenAI-style /v1/embeddings).
// Same bge-m3 GGUF as Ollama (cosine >= 0.9998 against Ollama's vectors on 2026-11-29), but
// batches work: Ollama 0.40.19 drops multi-input requests on this machine.

import { readJson } from './http.js'

export const LLAMA_HOST = 'http://127.0.0.1:8090'

/** Vectors for `texts`, in input order, from one request. */
export async function llamaEmbed(texts, { host = LLAMA_HOST, timeoutMs = 120000 } = {}) {
  const res = await fetch(`${host}/v1/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ input: texts }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const body = await readJson(res, 'llama-server /v1/embeddings')
  if (!res.ok) throw new Error(`llama-server /v1/embeddings: ${body.error?.message ?? res.status}`)
  const data = [...(body.data ?? [])].sort((a, b) => a.index - b.index)
  if (data.length !== texts.length) throw new Error(`llama-server returned ${data.length} vectors for ${texts.length} texts`)
  return data.map((d) => d.embedding)
}

/** true when a llama-server is up and has its model loaded. */
export async function llamaReady({ host = LLAMA_HOST } = {}) {
  try {
    const res = await fetch(`${host}/health`, { signal: AbortSignal.timeout(2000) })
    return res.ok && (await res.json()).status === 'ok'
  } catch {
    return false
  }
}
