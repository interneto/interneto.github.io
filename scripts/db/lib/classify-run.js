// Runs the classifier over a set of targets (Unsorted for db:classify, a sample for db:eval) and
// renders the review report. The decider is injected so tests and eval can stub or skip it.

import fs from 'node:fs'
import path from 'node:path'
import { K, neighbours, vote, candidateOptions, decisionState, findDuplicates, githubRepoHint } from './classifier.js'

/**
 * Writes `<date>-unsorted.report.md` and, when the plan is non-empty, `<date>-unsorted.plan.json`.
 * An empty plan removes a plan file left by an earlier run the same day, so the report and the
 * plan on disk always belong together. Returns both paths (planPath null when there is no plan).
 */
export function writeProposals(outDir, date, plan, report) {
  fs.mkdirSync(outDir, { recursive: true })
  const reportPath = path.join(outDir, `${date}-unsorted.report.md`)
  const planFile = path.join(outDir, `${date}-unsorted.plan.json`)
  fs.writeFileSync(reportPath, report)
  if (!plan.length) {
    fs.rmSync(planFile, { force: true })
    return { reportPath, planPath: null }
  }
  fs.writeFileSync(planFile, `${JSON.stringify(plan, null, 2)}\n`)
  return { reportPath, planPath: planFile }
}

/**
 * @returns {Promise<{ b, nbrs, vote, options, decision, chosen, duplicates, repoHint, seconds, error? }[]>}
 * `chosen` is the decision under method 'decider' (when it ran), else the vote's proposal.
 */
export async function classifyAll({ bookmarks, index, targets, method, decide, acceptFor, k = K, onProgress }) {
  const byId = new Map(bookmarks.map((b) => [b.id, b]))
  const rowOf = new Map(index.ids.map((id, i) => [id, i]))
  const results = []
  for (const b of targets) {
    const started = Date.now()
    const row = rowOf.get(b.id)
    const accept = acceptFor(b)
    const result = { b, nbrs: [], vote: { scores: [], proposal: null }, options: [], decision: null, chosen: null, duplicates: findDuplicates(b, bookmarks), repoHint: githubRepoHint(b, bookmarks.filter((x) => accept(x.id))), seconds: 0, decideSeconds: 0 }
    if (row !== undefined) {
      const query = index.matrix.subarray(row * index.dims, (row + 1) * index.dims)
      result.nbrs = neighbours(index, byId, query, { k, accept })
      result.vote = vote(result.nbrs)
      result.options = candidateOptions(result.vote.scores, result.nbrs)
      if (method === 'decider' && result.vote.proposal) {
        if (result.options.length >= 2) {
          const decideStarted = Date.now()
          try {
            const d = await decide({ state: decisionState(b), options: result.options })
            const opt = result.options.find((o) => o.label === d.label)
            if (opt) result.decision = { collection_id: opt.collection_id, path: result.vote.scores.find((s) => s.collection_id === opt.collection_id).path, confidence: d.confidence }
            else result.error = `the decider answered an unknown option: ${d.label}`
          } catch (error) {
            result.error = error.message
          }
          result.decideSeconds = (Date.now() - decideStarted) / 1000
        } else {
          result.decision = { ...result.vote.proposal }
        }
      }
    } else {
      result.error = 'not in the embedding index (run pnpm db:embed)'
    }
    result.chosen = (method === 'decider' && result.decision) || result.vote.proposal
    result.seconds = (Date.now() - started) / 1000
    results.push(result)
    onProgress?.(results.length, targets.length)
  }
  return results
}

/** 'decider' when its check passes; otherwise 'vote' with the reason. */
export async function resolveMethod(method, check) {
  if (method !== 'decider') return { method }
  try {
    await check()
    return { method }
  } catch (error) {
    return { method: 'vote', warning: `${error.message} — using the neighbour vote instead.` }
  }
}

const pct = (x) => (x == null ? '—' : x.toFixed(2))
const shorten = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

export function renderReport(results, { minConfidence, method, date }) {
  const sorted = [...results].sort((a, b) => (a.chosen?.confidence ?? -1) - (b.chosen?.confidence ?? -1))
  const inPlan = (r) => r.chosen && r.chosen.confidence >= minConfidence
  const lines = [
    `# Unsorted proposals, ${date}`,
    '',
    `Method: ${method}. Minimum confidence: ${minConfidence}. ${results.filter(inPlan).length} in the plan, ${results.filter((r) => !inPlan(r)).length} left in Unsorted. Lowest confidence first.`,
    '',
  ]
  for (const r of sorted) {
    const { b } = r
    lines.push(`## ${b.title || b.link}`, '', `- Link: ${b.link}`)
    if (b.excerpt) lines.push(`- Excerpt: ${shorten(b.excerpt, 200)}`)
    if (method === 'decider') lines.push(`- Decider: ${r.decision ? `${r.decision.path} (${pct(r.decision.confidence)})` : '—'}`)
    lines.push(`- Vote: ${r.vote.proposal ? `${r.vote.proposal.path} (${pct(r.vote.proposal.confidence)})` : '—'}`)
    if (method === 'decider' && r.decision && r.vote.proposal && r.decision.collection_id !== r.vote.proposal.collection_id) lines.push('- ⚠ methods disagree')
    const others = r.vote.scores.filter((s) => s.collection_id !== r.chosen?.collection_id).slice(0, 4)
    if (others.length) lines.push(`- Other candidates: ${others.map((s) => s.path).join(' · ')}`)
    if (r.nbrs.length) lines.push(`- Nearest: ${r.nbrs.slice(0, 3).map((x) => `${x.b.title} (${x.b.path}, ${pct(x.sim)})`).join(' · ')}`)
    for (const d of r.duplicates) lines.push(`- ⚠ Duplicate of ${d.id} in ${d.path}`)
    if (r.repoHint) lines.push(`- ⚠ GitHub repo: its app page looks bookmarked as "${r.repoHint.title}" in ${r.repoHint.path}; the rule is to add a \`Source-code:\` note there and send the repo to REVIEW`)
    if (r.error) lines.push(`- ⚠ ${r.error}`)
    if (!r.chosen) lines.push(`- **Left in Unsorted (${r.nbrs.length || !r.error ? 'no neighbours' : 'not embedded'})**`)
    else if (!inPlan(r)) lines.push(`- **Left in Unsorted (confidence < ${minConfidence})**`)
    else lines.push(`- **In plan** → ${r.chosen.path}`)
    lines.push('')
  }
  return lines.join('\n')
}
