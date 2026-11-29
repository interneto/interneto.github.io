// Measures the classifier on bookmarks that are already filed: each sampled bookmark is
// classified as if it were in Unsorted, without itself or same-link duplicates among its
// neighbours, and the proposal is compared with where it really is.
//
//   pnpm db:eval [--n 300] [--recent 100] [--seed 1] [--method both|vote] [--min-confidence 0.3]

import fs from 'node:fs'
import path from 'node:path'
import { readBookmarks, reviewCollectionIds, isEligibleNeighbour } from './lib/scope.js'
import { openStore, loadIndex } from './lib/embedding-store.js'
import { decide, ollayaCheck } from './lib/ollaya.js'
import { classifyAll } from './lib/classify-run.js'
import { sampleRandom, sampleRecent, leaveOneOutAccept, metrics, BUCKETS } from './lib/eval.js'
import { openMirror, runEmbed, MIRROR_PATH } from './embed.js'

const USAGE = 'Usage: pnpm db:eval [--n 300] [--recent 100] [--seed 1] [--method both|vote] [--min-confidence 0.3]'

function parseArgs(argv) {
  const out = { n: 300, recent: 100, seed: 1, method: 'both', minConfidence: 0.3 }
  const flags = { '--n': 'n', '--recent': 'recent', '--seed': 'seed', '--min-confidence': 'minConfidence' }
  for (let i = 0; i < argv.length; i++) {
    if (flags[argv[i]]) out[flags[argv[i]]] = Number(argv[++i])
    else if (argv[i] === '--method') out.method = argv[++i]
    else throw new Error(USAGE)
  }
  if (!['both', 'vote'].includes(out.method) || [out.n, out.recent, out.seed, out.minConfidence].some(Number.isNaN)) throw new Error(USAGE)
  return out
}

const p = (x) => `${(x * 100).toFixed(1)}%`

function printTable(name, m) {
  console.log(`\n${name} (n=${m.n})`)
  console.log(`   exact folder ${p(m.exact)} · top level ${p(m.top)} · candidate recall ${p(m.recall)} · ${m.secondsPerItem.toFixed(2)} s/item`)
  console.log(`   at min-confidence: coverage ${p(m.coverage)}, exact among those ${p(m.acceptedExact)}`)
  console.log(`   by confidence: ${BUCKETS.map((b) => `${b} ${m.buckets[b].n ? p(m.buckets[b].exact / m.buckets[b].n) : '—'} (${m.buckets[b].n})`).join(' · ')}`)
  if (m.errors) console.log(`   ⚠ ${m.errors} item(s) failed in this method and were answered by the vote instead`)
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  await runEmbed({ quiet: true })
  let method = args.method === 'both' ? 'decider' : 'vote'
  if (method === 'decider') {
    try {
      await ollayaCheck()
    } catch (error) {
      console.warn(`⚠ ${error.message} — measuring the neighbour vote only.`)
      method = 'vote'
    }
  }

  const mirror = openMirror()
  const bookmarks = readBookmarks(mirror)
  const reviewIds = reviewCollectionIds(mirror)
  mirror.close()
  const store = openStore()
  const index = loadIndex(store, bookmarks)
  store.close()
  const byId = new Map(bookmarks.map((b) => [b.id, b]))
  const eligibleIds = new Set(bookmarks.filter((b) => isEligibleNeighbour(b, reviewIds)).map((b) => b.id))
  const indexed = new Set(index.ids)
  const pool = bookmarks.filter((b) => eligibleIds.has(b.id) && indexed.has(b.id))
  const byLink = new Map()
  for (const b of bookmarks) byLink.set(b.link, [...(byLink.get(b.link) ?? []), b.id])

  const samples = [
    ['random', sampleRandom(pool, args.n, args.seed)],
    ['recent', sampleRecent(pool, args.recent)],
  ].filter(([, s]) => s.length)

  const output = { date: new Date().toISOString(), args: { ...args, method }, samples: {} }
  for (const [name, targets] of samples) {
    const started = Date.now()
    const rows = []
    const results = await classifyAll({
      bookmarks, index, targets, method, decide,
      acceptFor: (t) => leaveOneOutAccept(t, byLink, (id) => eligibleIds.has(id)),
      onProgress: (done, total) => {
        if (done % 10 && done !== total) return
        const rate = (Date.now() - started) / 1000 / done
        console.log(`   ${name}: ${done}/${total} (~${Math.round(rate * (total - done))}s left)`)
      },
    })
    for (const r of results) {
      rows.push({ id: r.b.id, truth: { collection_id: r.b.collection_id, path: r.b.path }, vote: r.vote.proposal, decider: method === 'decider' ? (r.decision ?? r.vote.proposal) : undefined, candidates: r.options.map((o) => o.collection_id), seconds: r.seconds, decideSeconds: r.decideSeconds, error: r.error })
    }
    // A decider error is the decider's failure, not the vote's: it only counts in the decider table.
    const voteMetrics = metrics(rows.map((r) => ({ ...r, proposal: r.vote, seconds: r.seconds - r.decideSeconds, error: undefined })), args.minConfidence)
    printTable(`${name} · vote`, voteMetrics)
    output.samples[name] = { vote: voteMetrics, rows: rows.map(({ id, truth, vote, decider, error }) => ({ id, truth: truth.path, vote: vote && { path: vote.path, confidence: vote.confidence }, decider: decider && { path: decider.path, confidence: decider.confidence }, error })) }
    if (method === 'decider') {
      const deciderMetrics = metrics(rows.map((r) => ({ ...r, proposal: r.decider })), args.minConfidence)
      printTable(`${name} · decider`, deciderMetrics)
      output.samples[name].decider = deciderMetrics
    }
  }

  const outDir = path.resolve(path.dirname(MIRROR_PATH), 'proposals')
  fs.mkdirSync(outDir, { recursive: true })
  const outPath = path.join(outDir, `eval-${output.date.slice(0, 10)}.json`)
  fs.writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`)
  console.log(`\n📝 ${outPath}`)
}

main().catch((error) => {
  console.error(`❌ ${error.message}`)
  process.exit(1)
})
