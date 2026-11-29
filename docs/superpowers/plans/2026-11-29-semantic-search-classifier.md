# Semantic Search and Unsorted Classifier Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Local embeddings over the Raindrop mirror, powering `db:search` (hybrid keyword +
semantic) and `db:classify`/`db:eval` (neighbour vote + pplx-decider proposals for `Unsorted`).

**Architecture:** `db:embed` keeps `data/embeddings.db` (one L2-normalised Float32 vector per
bookmark, from Ollama `bge-m3`) in sync with `data/raindrop.db`. Search loads the vectors into
one in-memory matrix and fuses cosine top-k with FTS5 via reciprocal rank fusion. The
classifier takes the k nearest filed neighbours, votes on folders (method 1), and asks
pplx-decider over Ollaya's HTTP API to choose among the top candidates (method 2); it writes a
`db:push` plan plus a Markdown report and never sends anything itself.

**Tech Stack:** Node 24 ESM, `node:sqlite`, `node:test`, global `fetch`, `node:crypto`. Ollama
(`http://localhost:11434`), Ollaya (`http://localhost:11435`).

**Spec:** `docs/superpowers/specs/2026-11-29-semantic-search-classifier-design.md`

## Global Constraints

- No new npm dependencies; Node built-ins only (`node:sqlite`, `fetch`).
- Nothing reaches Raindrop except through `pnpm db:push plan.json [--apply]`.
- `!nfo` (root title `!nfo`, paths `!nfo` or starting `!nfo / `) never enters the index, search
  results, reports, duplicate warnings or eval. No flag to include it.
- Nothing derived from the mirror goes in a committed file: `data/embeddings.db*` and
  `data/proposals/` are gitignored.
- Embedding model `bge-m3`, stored in `meta.model`; a different `meta.model` forces a full rebuild.
- Embedded text: title, domain, excerpt, note, newline-joined, empty parts skipped. Never the folder path.
- Classifier: k = 20 neighbours, 5 candidates, default `--min-confidence 0.3`, default `--method decider`.
- Eligible neighbours: not `Unsorted` (-1), not under `REVIEW` (77312734, may be absent), not under `!nfo`.
- RRF k = 60, up to 200 per list; search default `--limit 20`.
- Eval defaults: `--n 300`, `--recent 100`, `--seed 1`, `--method both`; confidence buckets
  ≥0.9, 0.7–0.9, 0.5–0.7, 0.3–0.5, <0.3; top level = 21 buckets (19 under `Apps & Services`, plus `Saved`, `Society`).
- New package scripts use `node --env-file-if-exists=.env scripts/db/<file>.js`. Run pnpm from PowerShell, never WSL.
- Test files live next to their module as `*.test.js` and use `node:test` + `node:assert/strict`, so `pnpm db:test` picks them up.

## Decisions taken while planning (beyond the spec)

- **Ollaya HTTP API verified on 2026-11-29**, so the CLI fallback in the spec is dropped
  (YAGNI). `POST http://localhost:11435/api/decide` with
  `{"model":"pplx-decider","state":{"bookmark":"<text>"},"questions":{"folder":{"type":"choice","instructions":"Which folder of the bookmark directory does `bookmark` belong in?","criteria":{"<label>":"<description>", ...}}},"keep_alive":"30m"}`
  returns `{"answers":{"folder":{"choice":"<label>","confidence":0.98,"probabilities":{...}}}, ...}`.
  2 options: 6.5 s eval, 26 s first load. `GET /api/tags` lists pulled models (server up check).
- **`lib/scope.js` is added** (not in the spec's file table): the `!nfo`/REVIEW/Unsorted rules are
  needed by embed, search, classify and eval alike, so they live in one place.
- Mirror rows are read through one query in `lib/scope.js`, shape `Bookmark` below.

```js
/** @typedef {{ id:number, title:string, link:string, domain:string, excerpt:string, note:string, created:string, collection_id:number, path:string }} Bookmark */
```

## Review Focus

1. A natural-language query full of FTS5 syntax (`"`, `*`, `-`, `:`, `AND`, `(`), accents, or nothing but
   punctuation: search must not throw; an empty query exits with a usage message. → Task 4 tests.
2. Bookmarks with no title and no excerpt (26 % lack an excerpt): the embed text must never be empty
   (falls back to the link) and Ollama must never receive `""`. → Task 1 test.
3. An Unsorted bookmark with no eligible neighbours, or all neighbours in one folder: vote returns no
   proposal (left out of the plan with reason "no neighbours") or confidence 1.0 without dividing by zero;
   the decider is not called with fewer than 2 options. → Task 5 tests.
4. Ollama or Ollaya down, or model not pulled, mid-run: clear message naming the fix (`ollama pull bge-m3`,
   `ollaya serve`, `ollaya pull pplx-decider`); `db:embed` keeps every committed batch, so a rerun resumes;
   `db:classify` falls back to `vote` with a warning. → Tasks 3 and 6 tests.
5. Index out of step with the mirror (bookmark deleted, Unsorted item not yet embedded): `topK` only returns
   ids present in the current mirror rows; `db:classify` runs the incremental embed first; `db:search` warns
   with counts when stale. → Tasks 2, 4 and 6 tests.

---

### Task 1: Embed text and vectors

**Files:**
- Create: `scripts/db/lib/embed-text.js`, `scripts/db/lib/vectors.js`
- Test: `scripts/db/lib/embed-text.test.js`, `scripts/db/lib/vectors.test.js`

**Interfaces:**
- Produces:
  - `embedText(b: Bookmark) -> string`: title, domain, excerpt, note joined by `\n`, trimmed parts, empties skipped; if the result is empty, returns `b.link`.
  - `textHash(text: string) -> string`: sha256 hex.
  - `toBlob(v: Float32Array) -> Uint8Array`, `fromBlob(b: Uint8Array) -> Float32Array` (copy, not a view on the buffer).
  - `normalize(v: number[]|Float32Array) -> Float32Array` (L2; a zero vector stays zero).
  - `buildIndex(entries: {id:number, vec:Float32Array}[]) -> { ids:number[], dims:number, matrix:Float32Array }`.
  - `topK(index, query: Float32Array, k: number, accept?: (id:number)=>boolean) -> {id:number, sim:number}[]`, sorted by sim desc (dot product; inputs are normalised).

- [ ] **Step 1: Write failing tests**
  - `embedText` joins `{title:'Lollop', domain:'lollop.io', excerpt:' Roll up walls ', note:''}` as `'Lollop\nlollop.io\nRoll up walls'`; never includes `path`; all-empty bookmark returns its link.
  - `textHash('a')` equals `'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb'`.
  - `fromBlob(toBlob(v))` deep-equals `v` for `Float32Array [0.5, -1, 3]`.
  - `normalize([3,4])` ≈ `[0.6, 0.8]`; `normalize([0,0])` is `[0,0]`.
  - `topK` over 4 vectors returns the right order, respects `k`, and skips ids where `accept` is false.
- [ ] **Step 2: Run `node --test scripts/db/lib/embed-text.test.js scripts/db/lib/vectors.test.js`.** Expected: FAIL (modules missing).
- [ ] **Step 3: Implement both modules** with the signatures above (`node:crypto` `createHash`).
- [ ] **Step 4: Rerun.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): embed text and in-memory vector index`.

### Task 2: Scope rules and mirror reading

**Files:**
- Create: `scripts/db/lib/scope.js`
- Test: `scripts/db/lib/scope.test.js` (fixture built with `writeRaindropDb` from `./raindrop-db.js`, as `push-plan.test.js` does)

**Interfaces:**
- Produces:
  - `UNSORTED_ID = -1`, `REVIEW_ID = 77312734`, `OFF_LIMITS_ROOT = '!nfo'`.
  - `isOffLimitsPath(path: string) -> boolean`.
  - `readBookmarks(mirrorDb) -> Bookmark[]`: every raindrop joined to its collection, **excluding `!nfo`**; `null` text fields become `''`.
  - `reviewCollectionIds(mirrorDb) -> Set<number>`: REVIEW and all descendants (via `parent_id`); empty set if REVIEW is absent.
  - `isEligibleNeighbour(b: Bookmark, reviewIds: Set<number>) -> boolean`: not Unsorted, not in `reviewIds`.
  - `topLevel(path: string) -> string`: second segment for `Apps & Services / X / ...`, else the root (`Saved`, `Society`).

- [ ] **Step 1: Write failing tests** with a fixture: roots `Apps & Services` (child `Gaming` > `Puzzle`), `Saved`, `!nfo` (child `Inner`), `REVIEW` (id 77312734, child id 5); bookmarks in each plus one in Unsorted.
  - `readBookmarks` never returns the `!nfo` bookmarks; does return the Unsorted one with path `Unsorted`.
  - `reviewCollectionIds` contains 77312734 and 5; on a fixture without REVIEW it is empty and nothing throws.
  - `isEligibleNeighbour` is false for Unsorted and REVIEW-child bookmarks, true for `Gaming / Puzzle`.
  - `topLevel('Apps & Services / Gaming / Puzzle') === 'Gaming'`, `topLevel('Saved / Content') === 'Saved'`.
- [ ] **Step 2: Run `node --test scripts/db/lib/scope.test.js`.** Expected: FAIL.
- [ ] **Step 3: Implement `scope.js`.** Check how `writeRaindropDb` stores Unsorted's path and match it.
- [ ] **Step 4: Rerun.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): shared scope rules for !nfo, REVIEW and Unsorted`.

### Task 3: Embedding store, Ollama client and `pnpm db:embed`

**Files:**
- Create: `scripts/db/lib/embedding-store.js`, `scripts/db/lib/ollama.js`, `scripts/db/embed.js`
- Modify: `package.json` (scripts `db:embed`, `db:search`, `db:classify`, `db:eval`), `.gitignore` (`data/embeddings.db*`, `data/proposals/`)
- Test: `scripts/db/lib/embedding-store.test.js`

**Interfaces:**
- Consumes: Task 1 (`embedText`, `textHash`, `toBlob`, `fromBlob`, `normalize`, `buildIndex`), Task 2 (`readBookmarks`).
- Produces:
  - `EMBEDDINGS_PATH` = `data/embeddings.db` (resolved from the script dir), `EMBED_MODEL = 'bge-m3'`.
  - `openStore(path=EMBEDDINGS_PATH) -> DatabaseSync` (creates the spec's `meta` and `embeddings` tables).
  - `syncEmbeddings(store, bookmarks: Bookmark[], embed: (texts:string[])=>Promise<number[][]>, { model, batchSize=64, onProgress? }) -> Promise<{ embedded:number, deleted:number, kept:number }>`: rebuild all if `meta.model !== model`; delete ids not in `bookmarks`; embed new/changed (hash mismatch) in batches, each batch in its own transaction; set `meta.model`, `meta.dims`, `meta.updated_at`.
  - `loadIndex(store, bookmarks: Bookmark[]) -> index` (Task 1 shape), only ids present in `bookmarks`.
  - `ollamaEmbed(texts: string[], { model=EMBED_MODEL, host='http://localhost:11434' }) -> Promise<number[][]>` via `POST /api/embed {model, input}`; `ollamaCheck(model) -> Promise<void>` throws `Error` with the message `Ollama is not reachable at <host>. Start Ollama.` or `Model <model> is not pulled. Run: ollama pull <model>`.
  - CLI `embed.js`: opens the mirror read-only, `readBookmarks`, `ollamaCheck`, `syncEmbeddings` with a progress line per batch, prints the final counts. Export `runEmbed({ quiet }) -> Promise<counts>` so `classify.js` can reuse it.

- [ ] **Step 1: Write failing tests** (in-memory store, fake `embed` returning deterministic vectors and recording calls):
  - first sync embeds all 3 fixture bookmarks; second sync with no changes calls `embed` zero times;
  - changing one bookmark's title re-embeds only that id; removing one deletes its row;
  - a different `model` re-embeds everything;
  - `embed` throwing on the 2nd batch (batchSize 1) leaves the 1st batch's row committed;
  - `embed` never receives an empty string (fixture bookmark with only a link);
  - `loadIndex` skips stored ids not present in the given bookmarks.
- [ ] **Step 2: Run `node --test scripts/db/lib/embedding-store.test.js`.** Expected: FAIL.
- [ ] **Step 3: Implement `embedding-store.js` and `ollama.js`, then `embed.js`; add package scripts and `.gitignore` entries.**
- [ ] **Step 4: Rerun the test.** Expected: PASS.
- [ ] **Step 5: Real run (PowerShell):** `ollama pull bge-m3`, then `pnpm db:embed`. Expected: embedded count equals `readBookmarks(mirror).length` (the mirror minus `!nfo`), then a second `pnpm db:embed` reports 0 embedded. Check `git status` shows no `data/` files.
- [ ] **Step 6: Commit** `feat(db): db:embed keeps a local bge-m3 index of the mirror`.

### Task 4: Hybrid search, `pnpm db:search`

**Files:**
- Create: `scripts/db/lib/search.js`, `scripts/db/search.js`
- Test: `scripts/db/lib/search.test.js`

**Interfaces:**
- Consumes: Tasks 1–3 (`topK`, `readBookmarks`, `openStore`, `loadIndex`, `ollamaEmbed`, `normalize`).
- Produces:
  - `ftsQuery(text: string) -> string|null`: words (Unicode letters/digits, `\p{L}\p{N}`) longer than 1 char, each double-quoted, joined with ` OR `; `null` when none.
  - `rrf(lists: number[][], k=60) -> {id:number, score:number}[]` sorted desc.
  - `parseArgs(argv) -> { query, since?, folder?, limit }` (`limit` default 20; `--since` accepts `YYYY-MM` or `YYYY-MM-DD`).
  - `matchesFilters(b: Bookmark, { since, folder }) -> boolean` (`created >= since`, case-insensitive substring of `path`).
  - CLI: FTS list = `SELECT rowid FROM raindrops_fts WHERE raindrops_fts MATCH ? ORDER BY rank LIMIT 1000`, filtered by allowed ids (the non-`!nfo` set from `readBookmarks`) and `matchesFilters`, cut to 200; vector list = `topK(..., 200, id => allowed && matches)`; fuse; print `created(10) | title | link | path`. If the store holds fewer ids than `readBookmarks` returns, print `⚠ index is stale: N of M bookmarks embedded; run pnpm db:embed`.

- [ ] **Step 1: Write failing tests**
  - `ftsQuery('web que "compara" modelos: Jev*, (AND)')` returns `'"web" OR "que" OR "compara" OR "modelos" OR "Jev" OR "AND"'`; `ftsQuery('?? !!')` is `null`; `ftsQuery('canción')` keeps the accent.
  - each `ftsQuery` output for those inputs runs against an in-memory FTS5 table without throwing.
  - `rrf([[1,2,3],[3,1]])` ranks 1 first, then 3, then 2.
  - `matchesFilters` with `since:'2026-09'` rejects `created:'2026-08-31T...'` and accepts `'2026-09-01T...'`; `folder:'gaming'` matches `Apps & Services / Gaming / Puzzle`.
  - `parseArgs([])` throws `Usage: pnpm db:search "<query>" [--since YYYY-MM[-DD]] [--folder <text>] [--limit N]`.
- [ ] **Step 2: Run `node --test scripts/db/lib/search.test.js`.** Expected: FAIL.
- [ ] **Step 3: Implement `lib/search.js` and the CLI.**
- [ ] **Step 4: Rerun.** Expected: PASS.
- [ ] **Step 5: Real check:** `pnpm db:search "web que compara modelos de decisión con gráficas" --since 2026-09`. Expected: `Jev Decision Index` in the top 5, no `!nfo` paths in the output.
- [ ] **Step 6: Commit** `feat(db): db:search, hybrid FTS + semantic search over the mirror`.

### Task 5: Classifier core and Ollaya client

**Files:**
- Create: `scripts/db/lib/classifier.js`, `scripts/db/lib/ollaya.js`
- Test: `scripts/db/lib/classifier.test.js`

**Interfaces:**
- Consumes: Task 1 (`topK`), Task 2 (`isEligibleNeighbour`, `topLevel`).
- Produces:
  - `K = 20`, `CANDIDATES = 5`.
  - `neighbours(index, byId: Map<number,Bookmark>, query: Float32Array, { k=K, accept }) -> {b:Bookmark, sim:number}[]`.
  - `vote(nbrs) -> { scores: {collection_id, path, score}[], proposal: {collection_id, path, confidence}|null }`: sum of sims per collection, desc; `confidence = top/total`; `null` when `nbrs` is empty. Clamp negative sims to 0; if every sim is 0, return `null`.
  - `candidateOptions(scores, nbrs, n=CANDIDATES) -> { label, collection_id, description }[]`: `label` = path with the first segment dropped when it is `Apps & Services`, segments joined by ` > `; `description` = up to 3 neighbour titles from that collection joined by `; `, each truncated to 60 chars.
  - `decisionState(b: Bookmark) -> string`: `<title> (<domain>). <excerpt> <note>` trimmed, excerpt truncated to 400 chars.
  - `findDuplicates(b, allBookmarks) -> Bookmark[]`: same `link`, different id.
  - `githubRepoHint(b, allBookmarks) -> Bookmark|null`: for `https://github.com/<owner>/<repo>` links only; first a bookmark whose `note` contains `github.com/<owner>/<repo>` (case-insensitive), else a non-github bookmark whose `title` or `domain` contains `<repo>` (case-insensitive, repo ≥ 4 chars); excludes `b` itself.
  - `buildPlan(proposals: {bookmark_id, collection_id, confidence}[], minConfidence) -> { plan: {bookmark_ids:number[], collection_id:number}[], left: proposals[] }`: groups by collection, ids sorted; below-threshold and null-collection proposals go to `left`.
  - `ollaya.js`: `decide({ state: string, options: {label, description}[], model='pplx-decider', host='http://localhost:11435', keepAlive='30m' }) -> Promise<{ label, confidence, probabilities }>` using the request shape under "Decisions"; throws if `options.length < 2`. `ollayaCheck(model) -> Promise<void>` via `GET /api/tags`, errors `Ollaya is not running. Start it: ollaya serve` or `Model <m> is not pulled. Run: ollaya pull <m>`.

- [ ] **Step 1: Write failing tests**
  - `vote` over nbrs `[A:0.9, A:0.8, B:0.5]` proposes A with confidence `1.7/2.2`; `vote([])` is `null`; single-folder nbrs give confidence 1.
  - `candidateOptions` caps at 5, labels `Gaming > Puzzle` for `Apps & Services / Gaming / Puzzle`, keeps `Saved > Content` as is.
  - `buildPlan([{1,c10,0.8},{2,c10,0.5},{3,c11,0.2},{4,null,0}], 0.3)` gives `[{bookmark_ids:[1,2], collection_id:10}]` and `left` ids 3 and 4; the plan passes `validatePlan` on a `writeRaindropDb` fixture containing those ids and collections.
  - `githubRepoHint` finds the app page by a `Source-code: https://github.com/Fourques/Takeboard` note, and by title `TakeBoard — AI canvas`; returns `null` for a non-repo link and for repo names under 4 chars.
  - `findDuplicates` returns the other bookmark with the same link, never `b`.
  - `decide` with one option rejects; with a stubbed `globalThis.fetch` it sends the exact body shape (model, `state.bookmark`, `questions.folder.type === 'choice'`, `criteria` keyed by label) and maps the response's `choice`/`confidence`.
- [ ] **Step 2: Run `node --test scripts/db/lib/classifier.test.js`.** Expected: FAIL.
- [ ] **Step 3: Implement `classifier.js` and `ollaya.js`.**
- [ ] **Step 4: Rerun.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(db): neighbour vote, candidate options and Ollaya decide client`.

### Task 6: `pnpm db:classify`

**Files:**
- Create: `scripts/db/classify.js`, `scripts/db/lib/classify-run.js`
- Test: `scripts/db/lib/classify-run.test.js`

**Interfaces:**
- Consumes: Task 2 (scope), Task 3 (`runEmbed`, `openStore`, `loadIndex`; Unsorted vectors come from the store, so no query embedding here), Task 5.
- Produces:
  - `classifyAll({ bookmarks, index, targets: Bookmark[], method: 'decider'|'vote', decide?, acceptFor: (target)=>((id)=>boolean), onProgress? }) -> Promise<Result[]>` where `Result = { b, vote, options, decision: {collection_id, path, confidence}|null, chosen: {collection_id, path, confidence}|null, duplicates, repoHint, nbrs, seconds }`. Each target's vector is read from `index` by id. `db:classify` passes `acceptFor = t => id => id !== t.id && eligible(id)`; `db:eval` passes the leave-one-out version (Task 7). `decide` is injected (tests stub it). Decider called only when `options.length >= 2`; with 1 option `decision` = that option at the vote's confidence.
  - `renderReport(results, { minConfidence, method, date }) -> string` (Markdown, lowest chosen confidence first; per item: title, link, excerpt ≤ 200 chars, decider and vote proposals with confidence, `⚠ methods disagree` when they differ, other candidates, 3 nearest neighbours with folders, duplicate and GitHub-repo warnings, `In plan` or `Left in Unsorted (confidence < X)` / `(no neighbours)`).
  - CLI `classify.js [--method decider|vote] [--min-confidence 0.3] [--out data/proposals]`: `runEmbed({quiet:true})`; targets = Unsorted bookmarks; none → `✅ Unsorted is empty` exit 0; method `decider` → `ollayaCheck`, on failure warn and switch to `vote`; `buildPlan`; `validatePlan` against the mirror (exit 1 listing errors if refused); write `YYYY-MM-DD-unsorted.plan.json` (only when the plan is non-empty) and `YYYY-MM-DD-unsorted.report.md`; print summary (`N proposed, M left in Unsorted`), both paths, and `Next: pnpm db:push <plan path>`.

- [ ] **Step 1: Write failing tests** with a fixture of filed bookmarks plus 3 Unsorted ones, a hand-built index and a stubbed `decide`:
  - a target gets neighbours only from eligible bookmarks, never itself, never REVIEW;
  - `method:'vote'` never calls `decide`; `method:'decider'` calls it once per target with ≥2 options;
  - a target whose only neighbours are in one folder skips the decider;
  - the report contains `methods disagree` when the stub picks a non-top vote option, contains `Left in Unsorted` for a low-confidence item, and contains no `!nfo` path even though the fixture has `!nfo` bookmarks.
- [ ] **Step 2: Run `node --test scripts/db/lib/classify-run.test.js`.** Expected: FAIL.
- [ ] **Step 3: Implement `classify-run.js` and `classify.js`.**
- [ ] **Step 4: Rerun.** Expected: PASS.
- [ ] **Step 5: Real check:** with Unsorted empty, `pnpm db:classify` prints `✅ Unsorted is empty` and exits 0. The Ollaya-down fallback is covered by a test: `ollayaCheck` rejecting makes the CLI's `resolveMethod('decider', check)` return `'vote'` and a warning (export `resolveMethod(method, check) -> Promise<{method, warning?}>` from `classify-run.js` and test it).
- [ ] **Step 6: Commit** `feat(db): db:classify writes a reviewed-before-push plan and report`.

### Task 7: `pnpm db:eval`

**Files:**
- Create: `scripts/db/eval-classify.js`, `scripts/db/lib/eval.js`
- Test: `scripts/db/lib/eval.test.js`

**Interfaces:**
- Consumes: Tasks 2, 3, 5, 6 (`classifyAll`).
- Produces:
  - `sampleRandom(items, n, seed) -> items` (mulberry32 PRNG, partial Fisher–Yates; same seed → same sample); `sampleRecent(items, n)` by `created` desc.
  - `leaveOneOutAccept(target, byLink: Map<string, number[]>, eligible: (id)=>boolean) -> (id)=>boolean`: rejects the target and every id sharing its link.
  - `bucket(confidence) -> '≥0.9'|'0.7–0.9'|'0.5–0.7'|'0.3–0.5'|'<0.3'`.
  - `metrics(rows, minConfidence) -> { n, exact, top, recall, buckets: {[b]: {n, exact}}, coverage, acceptedExact, secondsPerItem }` where each row is `{ truth: {collection_id, path}, proposal: {collection_id, path, confidence}|null, candidates: number[], seconds }`.
  - CLI `eval-classify.js [--n 300] [--recent 100] [--seed 1] [--method both|vote] [--min-confidence 0.3]`: eligible = `isEligibleNeighbour`; classify each sample with `classifyAll` and the leave-one-out `accept`; print a table per sample × method; progress line with ETA every 10 items; write `data/proposals/eval-YYYY-MM-DD.json` with per-item rows (id, truth path, vote and decider proposals with confidence).

- [ ] **Step 1: Write failing tests**
  - `sampleRandom` is deterministic for seed 1, differs for seed 2, never repeats an item, and returns all items when `n` ≥ length.
  - `leaveOneOutAccept` rejects the target and a same-link duplicate, accepts others.
  - `bucket(0.9) === '≥0.9'`, `bucket(0.3) === '0.3–0.5'`, `bucket(0.29) === '<0.3'`.
  - `metrics` on 4 hand-made rows gives the expected exact, top-level (via `topLevel`), recall, coverage at 0.3, and treats `proposal: null` as wrong and not covered.
- [ ] **Step 2: Run `node --test scripts/db/lib/eval.test.js`.** Expected: FAIL.
- [ ] **Step 3: Implement `lib/eval.js` and the CLI.**
- [ ] **Step 4: Rerun.** Expected: PASS.
- [ ] **Step 5: Real runs:** `pnpm db:eval --method vote` (fast), then `pnpm db:eval` (both methods, up to ~1 h; run in the background). Expected: two tables, an eval JSON in `data/proposals/`, nothing new in `git status`.
- [ ] **Step 6: Commit** `feat(db): db:eval measures vote vs decider on filed bookmarks`.

### Task 8: Docs and first results

**Files:**
- Modify: `scripts/README.md`, `docs/RAINDROP-CLEANUP.md`, `docs/RAINDROP-LOG.md`, `AGENTS.md` (the `Commands` block: the four new scripts, one line each)
- Modify: spec status line → `Status: implemented 2026-11-XX.`

- [ ] **Step 1:** `scripts/README.md`: new section "Semantic search and Unsorted classifier" with prerequisites (`ollama pull bge-m3`; Ollaya install, `ollaya pull pplx-decider`, `ollaya serve`), the four commands with their flags, and the mode-A loop `db:mirror` → `db:classify` → read report, edit plan → `db:push <plan>` → `--apply`.
- [ ] **Step 2:** `docs/RAINDROP-CLEANUP.md`: one line in the day-to-day workflow pointing to that section.
- [ ] **Step 3:** `docs/RAINDROP-LOG.md`: entry dated the eval day with both methods' exact, top-level, recall, bucket table and the chosen `--min-confidence`, contents copied from the eval output (no bookmark titles from `!nfo`; there are none by construction).
- [ ] **Step 4:** `pnpm db:test` and `pnpm typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `docs: semantic search and Unsorted classifier`.
