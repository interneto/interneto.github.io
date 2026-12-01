// Command-line defaults of db:classify and db:eval. The vote is the default method: on 2026-12-01
// it tied with pplx-decider on exact folder, its confidence filtered better, and it took 0.08 s
// per bookmark against 19 s (docs/RAINDROP-LOG.md). The decider option now runs on Ollama.

import path from 'node:path'

export const DEFAULT_MIN_CONFIDENCE = 0.4
const CLASSIFY_USAGE = 'Usage: pnpm db:classify [--method vote|decider] [--min-confidence 0.4] [--out data/proposals]'
const EVAL_USAGE = 'Usage: pnpm db:eval [--n 300] [--recent 100] [--seed 1] [--method both|vote] [--min-confidence 0.4]'

export function parseClassifyArgs(argv, defaultOutDir) {
  const out = { method: 'vote', minConfidence: DEFAULT_MIN_CONFIDENCE, outDir: defaultOutDir }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--method') out.method = argv[++i]
    else if (argv[i] === '--min-confidence') out.minConfidence = Number(argv[++i])
    else if (argv[i] === '--out') out.outDir = path.resolve(argv[++i])
    else throw new Error(CLASSIFY_USAGE)
  }
  if (!['decider', 'vote'].includes(out.method)) throw new Error(CLASSIFY_USAGE)
  if (!(out.minConfidence >= 0 && out.minConfidence <= 1)) throw new Error(`--min-confidence must be between 0 and 1. ${CLASSIFY_USAGE}`)
  return out
}

export function parseEvalArgs(argv) {
  const out = { n: 300, recent: 100, seed: 1, method: 'both', minConfidence: DEFAULT_MIN_CONFIDENCE }
  const flags = { '--n': 'n', '--recent': 'recent', '--seed': 'seed', '--min-confidence': 'minConfidence' }
  for (let i = 0; i < argv.length; i++) {
    if (flags[argv[i]]) out[flags[argv[i]]] = Number(argv[++i])
    else if (argv[i] === '--method') out.method = argv[++i]
    else throw new Error(EVAL_USAGE)
  }
  if (!['both', 'vote'].includes(out.method) || [out.n, out.recent, out.seed, out.minConfidence].some(Number.isNaN)) throw new Error(EVAL_USAGE)
  return out
}
