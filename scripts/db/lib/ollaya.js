// Decisions from a local Ollaya server (https://ollaya.dev). Request shape verified against
// Ollaya 0.18.0 on 2026-11-29: POST /api/decide with a `choice` question whose `criteria`
// maps each option label to a description.

const HOST = 'http://localhost:11435'
export const DECIDER_MODEL = 'pplx-decider'

/** One choice among `options`; returns the chosen label with the model's confidence. */
export async function decide({ state, options, model = DECIDER_MODEL, host = HOST, keepAlive = '30m' }) {
  if (!options || options.length < 2) throw new Error('decide needs at least 2 options')
  const res = await fetch(`${host}/api/decide`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      state: { bookmark: state },
      questions: {
        folder: {
          type: 'choice',
          instructions: 'Which folder of the bookmark directory does `bookmark` belong in?',
          criteria: Object.fromEntries(options.map((o) => [o.label, o.description || o.label])),
        },
      },
      keep_alive: keepAlive,
    }),
  })
  const body = await res.json()
  const answer = body.answers?.folder
  if (!res.ok || !answer) throw new Error(`Ollaya /api/decide: ${body.error ?? res.status}`)
  return { label: answer.choice, confidence: answer.confidence, probabilities: answer.probabilities }
}

/** Throws an Error whose message is the fix, when Ollaya is down or `model` is not pulled. */
export async function ollayaCheck(model = DECIDER_MODEL, { host = HOST } = {}) {
  let body
  try {
    body = await (await fetch(`${host}/api/tags`)).json()
  } catch {
    throw new Error('Ollaya is not running. Start it: ollaya serve')
  }
  const names = (body.models ?? []).map((m) => m.name)
  if (!names.some((n) => n === model || n.startsWith(`${model}:`))) {
    throw new Error(`Model ${model} is not pulled. Run: ollaya pull ${model}`)
  }
}
