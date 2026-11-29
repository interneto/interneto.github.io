// Proposes a folder for every bookmark in Unsorted. Writes a db:push plan and a report to
// data/proposals/ and sends nothing: review the report, edit the plan, then `pnpm db:push`.
//
//   pnpm db:classify [--method decider|vote] [--min-confidence 0.3] [--out data/proposals]

import fs from 'node:fs'
import path from 'node:path'
import { readBookmarks, reviewCollectionIds, isEligibleNeighbour, UNSORTED_ID } from './lib/scope.js'
import { openStore, loadIndex } from './lib/embedding-store.js'
import { buildPlan } from './lib/classifier.js'
import { decide, ollayaCheck } from './lib/ollaya.js'
import { classifyAll, renderReport, resolveMethod } from './lib/classify-run.js'
import { validatePlan } from './lib/push-plan.js'
import { openMirror, runEmbed, MIRROR_PATH } from './embed.js'

const USAGE = 'Usage: pnpm db:classify [--method decider|vote] [--min-confidence 0.3] [--out data/proposals]'

function parseArgs(argv) {
  const out = { method: 'decider', minConfidence: 0.3, outDir: path.resolve(path.dirname(MIRROR_PATH), 'proposals') }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--method') out.method = argv[++i]
    else if (argv[i] === '--min-confidence') out.minConfidence = Number(argv[++i])
    else if (argv[i] === '--out') out.outDir = path.resolve(argv[++i])
    else throw new Error(USAGE)
  }
  if (!['decider', 'vote'].includes(out.method)) throw new Error(USAGE)
  if (!(out.minConfidence >= 0 && out.minConfidence <= 1)) throw new Error(`--min-confidence must be between 0 and 1. ${USAGE}`)
  return out
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  await runEmbed({ quiet: true })

  const mirror = openMirror()
  const bookmarks = readBookmarks(mirror)
  const reviewIds = reviewCollectionIds(mirror)
  const targets = bookmarks.filter((b) => b.collection_id === UNSORTED_ID)
  if (!targets.length) {
    mirror.close()
    return console.log('✅ Unsorted is empty')
  }

  const { method, warning } = await resolveMethod(args.method, () => ollayaCheck())
  if (warning) console.warn(`⚠ ${warning}`)

  const store = openStore()
  const index = loadIndex(store, bookmarks)
  store.close()
  const byId = new Map(bookmarks.map((b) => [b.id, b]))
  const eligible = (id) => isEligibleNeighbour(byId.get(id), reviewIds)
  console.log(`🔎 Classifying ${targets.length} Unsorted bookmark(s) with ${method}...`)
  const results = await classifyAll({
    bookmarks, index, targets, method, decide, acceptFor: (t) => (id) => id !== t.id && eligible(id),
    onProgress: (done, total) => console.log(`   ${done}/${total}`),
  })

  const { plan, left } = buildPlan(results.map((r) => ({ bookmark_id: r.b.id, collection_id: r.chosen?.collection_id ?? null, confidence: r.chosen?.confidence ?? 0 })), args.minConfidence)
  if (plan.length) {
    const { errors } = validatePlan(mirror, plan)
    if (errors.length) {
      mirror.close()
      throw new Error(`the plan was refused by validatePlan:\n${errors.map((e) => `   - ${e}`).join('\n')}`)
    }
  }
  mirror.close()

  const date = new Date().toISOString().slice(0, 10)
  fs.mkdirSync(args.outDir, { recursive: true })
  const reportPath = path.join(args.outDir, `${date}-unsorted.report.md`)
  fs.writeFileSync(reportPath, renderReport(results, { minConfidence: args.minConfidence, method, date }))
  const proposed = plan.reduce((n, op) => n + op.bookmark_ids.length, 0)
  console.log(`✅ ${proposed} proposed, ${left.length} left in Unsorted`)
  console.log(`📝 Report: ${reportPath}`)
  if (plan.length) {
    const planPath = path.join(args.outDir, `${date}-unsorted.plan.json`)
    fs.writeFileSync(planPath, `${JSON.stringify(plan, null, 2)}\n`)
    console.log(`📝 Plan:   ${planPath}`)
    console.log(`Next: read the report, edit the plan, then pnpm db:push ${path.relative(process.cwd(), planPath)}`)
  }
}

main().catch((error) => {
  console.error(`❌ ${error.message}`)
  process.exit(1)
})
