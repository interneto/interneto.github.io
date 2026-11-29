// Picks the embedding backend: a running llama-server (batches, fast) or else Ollama (one text
// per request). Both serve bge-m3 and give the same vectors. `embed(texts)` never throws for a
// single bad text: that text comes back as null, and syncEmbeddings leaves it for the next run.

import { EMBED_MODEL } from './embedding-store.js'
import { llamaEmbed, llamaReady } from './llama-server.js'
import { ollamaCheck, ollamaEmbed } from './ollama.js'

async function eachOrNull(texts, one) {
  const out = []
  for (const t of texts) {
    try {
      out.push(await one(t))
    } catch {
      out.push(null)
    }
  }
  return out
}

/** @returns {Promise<{ name: 'llama-server'|'ollama', embed: (texts: string[]) => Promise<(number[]|null)[]> }>} */
export async function pickEmbedder({ llamaOptions = {}, ollamaOptions = {} } = {}) {
  if (await llamaReady(llamaOptions)) {
    return {
      name: 'llama-server',
      embed: async (texts) => {
        try {
          return await llamaEmbed(texts, llamaOptions)
        } catch {
          return eachOrNull(texts, async (t) => (await llamaEmbed([t], llamaOptions))[0])
        }
      },
    }
  }
  await ollamaCheck(EMBED_MODEL, ollamaOptions)
  return {
    name: 'ollama',
    embed: (texts) => eachOrNull(texts, async (t) => (await ollamaEmbed([t], ollamaOptions))[0]),
  }
}
