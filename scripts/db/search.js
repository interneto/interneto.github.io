// Hybrid search over the mirror: FTS5 keywords + bge-m3 similarity, fused by reciprocal rank.
// Never lists `!nfo` (scope.js drops it before anything else sees it).
//
//   pnpm db:search "web que compara modelos con gráficas" [--since 2026-09] [--folder AI] [--limit 20]

import { readBookmarks } from './lib/scope.js'
import { openStore, loadIndex } from './lib/embedding-store.js'
import { pickEmbedder } from './lib/embedder.js'
import { normalize, topK } from './lib/vectors.js'
import { ftsQuery, rrf, parseArgs, matchesFilters } from './lib/search.js'
import { openMirror } from './embed.js'

const PER_LIST = 200

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const mirror = openMirror()
  const bookmarks = readBookmarks(mirror)
  const byId = new Map(bookmarks.map((b) => [b.id, b]))
  const allowed = (id) => {
    const b = byId.get(id)
    return b !== undefined && matchesFilters(b, args)
  }

  const lists = []
  const fts = ftsQuery(args.query)
  if (fts) {
    const ids = mirror.prepare('SELECT rowid AS id FROM raindrops_fts WHERE raindrops_fts MATCH ? ORDER BY rank LIMIT 1000').all(fts).map((r) => r.id)
    lists.push(ids.filter(allowed).slice(0, PER_LIST))
  }
  mirror.close()

  const store = openStore()
  const index = loadIndex(store, bookmarks)
  store.close()
  if (index.ids.length < bookmarks.length) {
    console.warn(`⚠ index is stale: ${index.ids.length} of ${bookmarks.length} bookmarks embedded; run pnpm db:embed`)
  }
  if (index.ids.length) {
    const [vec] = await (await pickEmbedder()).embed([args.query])
    if (!vec) throw new Error('the query could not be embedded; is the embedding server healthy?')
    if (vec.length !== index.dims) throw new Error(`the query vector has ${vec.length} dimensions but the index holds ${index.dims}; is another model serving embeddings?`)
    lists.push(topK(index, normalize(vec), PER_LIST, allowed).map((r) => r.id))
  }

  const results = rrf(lists).slice(0, args.limit)
  if (!results.length) return console.log('No matches.')
  for (const { id } of results) {
    const b = byId.get(id)
    console.log(`${b.created.slice(0, 10)} | ${b.title} | ${b.link} | ${b.path}`)
  }
}

main().catch((error) => {
  console.error(`❌ ${error.message}`)
  process.exit(1)
})
