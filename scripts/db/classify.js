// Proposes a folder for every bookmark in Unsorted. Writes a db:push plan and a report to
// data/proposals/ and sends nothing: review the report, edit the plan, then `pnpm db:push`.
//
//   pnpm db:classify [--method vote|decider] [--min-confidence 0.4] [--out data/proposals]

import path from 'node:path'
import { readBookmarks, reviewCollectionIds, isEligibleNeighbour, UNSORTED_ID } from './lib/scope.js'
import { openStore, loadIndex } from './lib/embedding-store.js'
import { buildPlan } from './lib/classifier.js'
import { decide, deciderCheck } from './lib/decider.js'
import { classifyAll, renderReport, resolveMethod, writeProposals } from './lib/classify-run.js'
import { parseClassifyArgs } from './lib/classify-args.js'
import { validatePlan } from './lib/push-plan.js'
import { openMirror, runEmbed, MIRROR_PATH } from './embed.js'

async function main() {
  const args = parseClassifyArgs(process.argv.slice(2), path.resolve(path.dirname(MIRROR_PATH), 'proposals'))
  await runEmbed({ quiet: true })

  const mirror = openMirror()
  const bookmarks = readBookmarks(mirror)
  const reviewIds = reviewCollectionIds(mirror)
  const targets = bookmarks.filter((b) => b.collection_id === UNSORTED_ID)
  if (!targets.length) {
    mirror.close()
    return console.log('✅ Unsorted is empty')
  }

  const { method, warning } = await resolveMethod(args.method, () => deciderCheck())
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
  const report = renderReport(results, { minConfidence: args.minConfidence, method, date })
  const { reportPath, planPath } = writeProposals(args.outDir, date, plan, report)
  const proposed = plan.reduce((n, op) => n + op.bookmark_ids.length, 0)
  console.log(`✅ ${proposed} proposed, ${left.length} left in Unsorted`)
  console.log(`📝 Report: ${reportPath}`)
  if (planPath) {
    console.log(`📝 Plan:   ${planPath}`)
    console.log(`Next: read the report, edit the plan, then pnpm db:push ${path.relative(process.cwd(), planPath)}`)
  }
}

main().catch((error) => {
  console.error(`❌ ${error.message}`)
  process.exit(1)
})
