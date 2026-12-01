// Picks the embedding backend: a running llama-server (batches, fast) or else Ollama (one text
// per request). Both serve bge-m3 and give the same vectors. `embed(texts)` does not throw for a
// single bad text: that text comes back as null, and syncEmbeddings leaves it for the next run.
// After a few failures in a row it re-checks the backend, and throws with the fix if it is gone,
// so an outage stops the run instead of skipping every remaining text.

import { EMBED_MODEL } from './embedding-store.js'
import { llamaEmbed, llamaReady, LLAMA_HOST } from './llama-server.js'
import { ollamaCheck, ollamaEmbed } from './ollama.js'

const SINGLE_TIMEOUT_MS = 15000 // one text at a time, after its batch failed
const RECHECK_AFTER = 3 // consecutive failed texts

async function eachOrNull(texts, one, healthCheck) {
  const out = []
  let failuresInARow = 0
  for (const t of texts) {
    try {
      out.push(await one(t))
      failuresInARow = 0
    } catch {
      out.push(null)
      if (++failuresInARow >= RECHECK_AFTER) {
        await healthCheck() // throws with the fix when the backend is gone
        failuresInARow = 0
      }
    }
  }
  return out
}

/** @returns {Promise<{ name: 'llama-server'|'ollama', embed: (texts: string[]) => Promise<(number[]|null)[]> }>} */
export async function pickEmbedder({ llamaOptions = {}, ollamaOptions = {} } = {}) {
  if (await llamaReady(llamaOptions)) {
    const llamaCheck = async () => {
      if (!(await llamaReady(llamaOptions))) {
        throw new Error(`llama-server stopped answering at ${llamaOptions.host ?? LLAMA_HOST}. Restart it (scripts/README.md), or stop it to use Ollama, then rerun: finished batches are kept.`)
      }
    }
    return {
      name: 'llama-server',
      embed: async (texts) => {
        try {
          return await llamaEmbed(texts, llamaOptions)
        } catch {
          await llamaCheck()
          return eachOrNull(texts, async (t) => (await llamaEmbed([t], { ...llamaOptions, timeoutMs: llamaOptions.singleTimeoutMs ?? SINGLE_TIMEOUT_MS }))[0], llamaCheck)
        }
      },
    }
  }
  await ollamaCheck(EMBED_MODEL, ollamaOptions)
  return {
    name: 'ollama',
    embed: (texts) => eachOrNull(texts, async (t) => (await ollamaEmbed([t], ollamaOptions))[0], () => ollamaCheck(EMBED_MODEL, ollamaOptions)),
  }
}
