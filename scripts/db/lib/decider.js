// Decisions from Ollama's native /v1/systemone (0.40.4 or newer), verified on 2026-12-01 with
// kev:4b-q8_0 (Apache-2.0, 4.5 GB): a `choice` question whose `criteria` maps each option label to
// a description. Ollama drops some connections on this machine, so each request is retried.

import { readJson } from './http.js'
import { ollamaCheck } from './ollama.js'

const HOST = 'http://localhost:11434'
export const DECIDER_MODEL = 'kev:4b-q8_0'
const TIMEOUTS_MS = [30000, 30000, 60000] // one attempt each; the first one may load the model

/** One choice among `options`; returns the chosen label with the model's confidence. */
export async function decide({ state, options, model = DECIDER_MODEL, host = HOST, retryDelayMs = 500, timeoutsMs = TIMEOUTS_MS }) {
  if (!options || options.length < 2) throw new Error('decide needs at least 2 options')
  const request = JSON.stringify({
    model,
    state: { bookmark: state },
    questions: {
      folder: {
        type: 'choice',
        instructions: 'Which folder of the bookmark directory does `bookmark` belong in?',
        criteria: Object.fromEntries(options.map((o) => [o.label, o.description || o.label])),
      },
    },
    keep_alive: '30m',
  })
  let lastError
  for (const [attempt, timeoutMs] of timeoutsMs.entries()) {
    if (attempt) await new Promise((r) => setTimeout(r, retryDelayMs))
    try {
      const res = await fetch(`${host}/v1/systemone`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: request, signal: AbortSignal.timeout(timeoutMs) })
      const body = await readJson(res, 'Ollama /v1/systemone')
      const answer = body.answers?.folder
      if (!res.ok || !answer) throw new Error(`Ollama /v1/systemone: ${body.error?.message ?? body.error ?? res.status}`)
      if (!Number.isFinite(answer.confidence)) throw new Error('Ollama /v1/systemone: the answer has no confidence')
      return { label: answer.choice, confidence: answer.confidence, probabilities: answer.probabilities }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

/** Throws an Error whose message is the fix, when Ollama is down or the model is not pulled. */
export const deciderCheck = (model = DECIDER_MODEL, options) => ollamaCheck(model, options)
