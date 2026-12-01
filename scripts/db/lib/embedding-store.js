// data/embeddings.db: one L2-normalised Float32 vector per bookmark, kept apart from the mirror
// so `db:full` never loses it. Gitignored: it is derived from the mirror.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { embedText, textHash } from './embed-text.js'
import { toBlob, fromBlob, normalize, buildIndex } from './vectors.js'

export const EMBEDDINGS_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data/embeddings.db')
export const EMBED_MODEL = 'bge-m3'

export function openStore(storePath = EMBEDDINGS_PATH) {
  if (storePath !== ':memory:') fs.mkdirSync(path.dirname(storePath), { recursive: true })
  const db = new DatabaseSync(storePath)
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS embeddings (id INTEGER PRIMARY KEY, hash TEXT NOT NULL, vec BLOB NOT NULL);
  `)
  return db
}

const getMeta = (db, key) => db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value
const setMeta = (db, key, value) => db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, String(value))

function transaction(db, fn) {
  db.exec('BEGIN')
  try {
    fn()
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/**
 * Brings the store in line with `bookmarks`: embeds new and changed ones in batches (each batch
 * committed on its own, so an interrupted run resumes), deletes the rest. A different `model`
 * than the stored one re-embeds everything.
 */
export async function syncEmbeddings(store, bookmarks, embed, { model, batchSize = 64, onProgress } = {}) {
  if (getMeta(store, 'model') !== model) {
    transaction(store, () => {
      store.exec('DELETE FROM embeddings')
      store.exec("DELETE FROM meta WHERE key = 'dims'")
      setMeta(store, 'model', model)
    })
  }
  const stored = new Map(store.prepare('SELECT id, hash FROM embeddings').all().map((r) => [r.id, r.hash]))
  const wanted = new Set(bookmarks.map((b) => b.id))
  const gone = [...stored.keys()].filter((id) => !wanted.has(id))
  if (gone.length) {
    const del = store.prepare('DELETE FROM embeddings WHERE id = ?')
    transaction(store, () => gone.forEach((id) => del.run(id)))
  }

  const todo = []
  for (const b of bookmarks) {
    const text = embedText(b)
    const hash = textHash(text)
    if (stored.get(b.id) !== hash) todo.push({ id: b.id, text, hash })
  }
  const put = store.prepare('INSERT OR REPLACE INTO embeddings (id, hash, vec) VALUES (?, ?, ?)')
  let embedded = 0
  let failed = 0
  for (let i = 0; i < todo.length; i += batchSize) {
    const batch = todo.slice(i, i + batchSize)
    const vectors = await embed(batch.map((t) => t.text))
    if (vectors.length !== batch.length) throw new Error(`the embedder returned ${vectors.length} vectors for ${batch.length} texts`)
    // Every vector must match the index's dimensions: a different model answering on the
    // embedding port would otherwise corrupt the index silently.
    let dims = Number(getMeta(store, 'dims')) || null
    for (const v of vectors) {
      if (v == null) continue
      dims ??= v.length
      if (v.length !== dims) throw new Error(`the embedder returned ${v.length}-dimension vectors but the index holds ${dims}; is another model serving embeddings? Nothing from this batch was stored.`)
    }
    transaction(store, () => {
      batch.forEach((t, j) => {
        // null: the embedder gave up on this text; leave it out so the next sync retries it.
        if (vectors[j] == null) return failed++
        put.run(t.id, t.hash, toBlob(normalize(vectors[j])))
        embedded++
        if (!getMeta(store, 'dims')) setMeta(store, 'dims', vectors[j].length)
      })
      setMeta(store, 'updated_at', new Date().toISOString())
    })
    onProgress?.(embedded + failed, todo.length)
  }
  return { embedded, deleted: gone.length, kept: bookmarks.length - todo.length, failed }
}

/** The in-memory index (vectors.js) of the stored vectors whose ids are in `bookmarks`. */
export function loadIndex(store, bookmarks) {
  const wanted = new Set(bookmarks.map((b) => b.id))
  const entries = []
  for (const r of store.prepare('SELECT id, vec FROM embeddings ORDER BY id').iterate()) {
    if (wanted.has(r.id)) entries.push({ id: r.id, vec: fromBlob(r.vec) })
  }
  return buildIndex(entries)
}
