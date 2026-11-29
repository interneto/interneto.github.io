// Keeps data/embeddings.db in step with the mirror: one bge-m3 vector per bookmark outside `!nfo`.
//
//   pnpm db:embed      embed new and changed bookmarks, drop removed ones
//
// Needs Ollama running locally with the model pulled (`ollama pull bge-m3`).

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { readBookmarks } from './lib/scope.js'
import { openStore, syncEmbeddings, EMBED_MODEL } from './lib/embedding-store.js'
import { ollamaCheck, ollamaEmbed } from './lib/ollama.js'

export const MIRROR_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data/raindrop.db')

export function openMirror() {
  if (!fs.existsSync(MIRROR_PATH)) throw new Error('data/raindrop.db not found. Run `pnpm db:pull` first.')
  return new DatabaseSync(MIRROR_PATH, { readOnly: true })
}

/** Embeds what changed; returns the counts. Throws with the fix when Ollama is not ready. */
export async function runEmbed({ quiet = false } = {}) {
  const mirror = openMirror()
  const bookmarks = readBookmarks(mirror)
  mirror.close()
  await ollamaCheck(EMBED_MODEL)
  const store = openStore()
  const started = Date.now()
  let last = 0
  const counts = await syncEmbeddings(store, bookmarks, (texts) => ollamaEmbed(texts), {
    model: EMBED_MODEL,
    onProgress: (done, total) => {
      if (quiet || (Date.now() - last < 2000 && done !== total)) return
      last = Date.now()
      const rate = done / ((Date.now() - started) / 1000)
      const eta = Math.round((total - done) / rate)
      console.log(`   ${done}/${total} embedded (${rate.toFixed(0)}/s, ~${eta}s left)`)
    },
  })
  store.close()
  if (!quiet || counts.embedded || counts.deleted) {
    console.log(`✅ data/embeddings.db: ${counts.embedded} embedded, ${counts.deleted} removed, ${counts.kept} unchanged (${EMBED_MODEL})`)
  }
  return counts
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runEmbed().catch((error) => {
    console.error(`❌ ${error.message}`)
    process.exit(1)
  })
}
