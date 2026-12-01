# Semantic search and Unsorted classifier over the Raindrop mirror

Date: 2026-11-29. Status: implemented 2026-12-01; after measuring, the defaults became `--method vote` and `--min-confidence 0.4` (see `docs/RAINDROP-LOG.md`). Plan: `docs/superpowers/plans/2026-11-29-semantic-search-classifier.md`.

## Intent

The maintainer keeps ~47,000 Raindrop bookmarks in ~2,230 collections, mirrored locally in
`data/raindrop.db` (see `scripts/README.md`, "Full account mirror"). Two needs:

1. **Find a bookmark from a vague memory** ("a site that compared Jev-like models with
   charts, saved a month or two ago"), even without remembering a word in it. Raindrop's own
   search is not deep enough.
2. **Classify `Unsorted` faster.** Today an agent does it by hand: it looks for similar
   bookmarks already filed and puts the new one next to them (see `docs/RAINDROP-LOG.md`,
   "Unsorted pass" entries). The tool should do the looking-up and propose a folder.

Both rest on one thing: an embedding per bookmark, computed locally.

## Goals

- `pnpm db:embed` keeps a local vector index of every bookmark up to date, incrementally.
- `pnpm db:search "<query>"` returns the best matches, mixing keyword and semantic search.
- `pnpm db:classify` proposes a folder for every bookmark in `Unsorted` and writes a
  `db:push` plan plus a human-readable report. It never sends anything to Raindrop.
- `pnpm db:eval` measures how often the proposals would be right, on bookmarks already
  filed, for both classification methods, so the maintainer can decide with numbers.

## Non-goals

- Fetching page contents. Only what the mirror stores: title, excerpt, note, domain.
- Running in CI. GitHub runners have no Ollama/GPU; this is local only.
- Any UI on the site.
- Applying proposals automatically (option B/C, considered later once `db:eval` justifies it).
- Fine-tuning any model.

## Anti-goals (a failure even if it works)

- Anything that reaches Raindrop outside the existing `pnpm db:push plan.json [--apply]` path.
- Anything derived from the mirror landing in a committed file: the mirror holds the
  off-limits root `!nfo`.
- New npm dependencies. The `scripts/db/` tooling uses only Node built-ins (`node:sqlite`,
  `fetch`); keep it that way.
- An evaluation that leaks the answer (see "Evaluation").

## Constraints

- Machine: RTX 2060 SUPER 8 GB, 16 GB RAM, Ryzen 5 3600X, Windows 11. Node 24 (`node:sqlite`).
- Ollama 0.40 is installed (has `gemma4`). Ollaya 0.18.0 is installed per-user at
  `%LOCALAPPDATA%\Programs\Ollaya\bin\ollaya.exe`, with `pplx-decider:latest` pulled
  (4B, F32, 9.1 GB, Apache-2.0). It does not fit in VRAM: one decision with 19 options took
  ~13 s. Fewer options should be faster; measure it.
- 26 % of bookmarks (12,431) have no excerpt: title, domain and note only.
- pnpm runs from PowerShell, never WSL (`AGENTS.md`).

## Approaches considered

All three share the vector index and the neighbour search; they differ in who picks the folder.

1. **Neighbour vote.** Take the k most similar filed bookmarks; each votes for its folder,
   weighted by similarity. Confidence = the winner's share of the vote. Instant and easy to
   read, but repeats whatever the neighbours got wrong.
2. **Neighbour candidates + pplx-decider.** The vote's top folders become 3-5 candidates;
   pplx-decider picks one with a calibrated confidence. Can override the vote when the
   content clearly fits another candidate; costs seconds per bookmark, and nobody knows yet
   whether it beats the vote.
3. **Neighbour candidates + a reasoning LLM** (gemma4, or the agent in session). Readable
   reasons, but slowest, uncalibrated, and what the agent already does by hand.

**Chosen: 2, with 1 inside it.** Method 1 is the first step of method 2, so both are
produced on every run and `db:eval` compares them on the same sample. 3 was dropped: it
measures nothing new. Mode A was chosen: proposals only, reviewed before `db:push`.

## Design

### Files

New, all under `scripts/db/` (plain ESM `.js`, Node built-ins only):

| File                | Role                                                                         |
|---------------------|------------------------------------------------------------------------------|
| `embed.js`          | `pnpm db:embed`: build/update `data/embeddings.db`                           |
| `search.js`         | `pnpm db:search`                                                             |
| `classify.js`       | `pnpm db:classify`                                                           |
| `eval-classify.js`  | `pnpm db:eval`                                                               |
| `lib/embed-text.js` | the text embedded for one bookmark                                           |
| `lib/vectors.js`    | load vectors into memory, cosine top-k                                       |
| `lib/ollama.js`     | embeddings client                                                            |
| `lib/ollaya.js`     | decision client                                                              |
| `lib/classifier.js` | eligibility, vote, candidates, decision, plan building (pure where possible) |
| `*.test.js`         | node:test suites for the pure parts; picked up by `pnpm db:test`             |

`package.json` gains the four scripts, with `--env-file-if-exists=.env` like the others.
`.gitignore` gains `data/embeddings.db*` and `data/proposals/`.

### Embedding index: `data/embeddings.db`

A separate SQLite file (gitignored), so rebuilding the mirror (`db:full`) never loses it
and it never touches the mirror's schema.

```sql
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);      -- model, dims, updated_at
CREATE TABLE embeddings (
  id   INTEGER PRIMARY KEY,   -- raindrops.id
  hash TEXT NOT NULL,         -- sha256 of the embedded text
  vec  BLOB NOT NULL          -- Float32Array, L2-normalised
);
```

- **Model:** `bge-m3` through Ollama (multilingual: queries are in Spanish, most bookmarks
  in English; 1024 dims). Builder's call to swap for another multilingual Ollama embedding
  model if `bge-m3` is unavailable or clearly worse; record it in `meta`. If `meta.model`
  differs from the configured model, `db:embed` rebuilds everything.
- **Text embedded** (`lib/embed-text.js`): title, domain, excerpt and note, joined with
  newlines; empty parts skipped. **The folder path is not embedded**: classification
  queries come from `Unsorted` bookmarks that have no folder, so filed bookmarks must be
  embedded the same way, and the evaluation must not see the answer.
- **Incremental:** for every row in `raindrops`, compute the text hash; embed only ids that
  are new or whose hash changed; delete ids no longer in the mirror. Batch requests
  (`POST http://localhost:11434/api/embed` with `input: [...]`), commit every batch so an
  interrupted first run resumes. Print progress and a final count. A first full run is
  ~47k texts; expect minutes to tens of minutes on this GPU.
- **Prerequisite check:** if Ollama is not reachable or the model is not pulled, exit with
  the exact command to fix it (`ollama pull bge-m3`).

### Search: `pnpm db:search "<query>" [--since YYYY-MM[-DD]] [--folder <text>] [--limit N]`

- Runs `db:embed`'s incremental step? **No**: search reads whatever index exists and warns
  if `embeddings` holds fewer ids than `raindrops` (stale). Keeps search fast.
- Hybrid ranking with reciprocal rank fusion (k = 60) of two lists of up to 200 each:
  FTS5 (`raindrops_fts MATCH`, bm25) and cosine similarity of the query embedding.
  Filters (`--since` on `created`, `--folder` as a case-insensitive substring of the
  collection path) apply before fusion.
- FTS query: tokenise the user's text into words and OR them, quoted, so punctuation in a
  natural-language query cannot break FTS5 syntax.
- Output, one line each: created date, title, link, folder path. Default limit 20.
- **Never includes `!nfo`.** `RAINDROP-CLEANUP.md` says off-limits roots are "do not touch,
  do not list", and an agent usually runs this command. No flag to include it (maintainer's
  decision, 2026-11-29). The same exclusion applies to the classifier, its report, duplicate
  warnings and `db:eval`. `db:embed` also skips `!nfo` bookmarks, so they never enter the
  index at all.

### Classification

**Eligible neighbours** (`lib/classifier.js`): bookmarks with a collection that is not
`Unsorted` (-1), not under `REVIEW` (77312734), not under the `!nfo` root, and not Trash.
Resolve subtrees through `collections.path`/`parent_id` by name and id at runtime; don't
hard-code beyond the ids in `docs/RAINDROP-CLEANUP.md`. `REVIEW` may be absent from the
mirror (it is on 2026-11-29) and Trash is never mirrored: both cases must simply work.
`Unsorted` is empty on 2026-11-29, so `db:eval` is the first real test; `db:classify` needs
a fixture-based test for its plan and report.

For one bookmark:

1. Embed its text; find the top **k = 20** eligible neighbours by cosine.
2. **Method 1 (vote):** score per collection = sum of neighbour similarities. Proposal =
   top collection; confidence = its score / total score. Keep the scored list.
3. **Candidates:** top **5** collections by score (fewer if fewer exist).
4. **Method 2 (decider):** one pplx-decider `choice` question over the candidates.
   - State: `Bookmark: <title> (<domain>). <excerpt> <note>`.
   - Each option: label = the collection path below the root, e.g.
     `System Administration > Emulation & Virtualization > ... > Xbox Translation Layer`
     (drop the leading `Apps & Services / ` style root only if unambiguous; builder's call),
     description = up to 3 titles of that collection's neighbours from step 1.
   - Question text: which folder of the maintainer's bookmark directory it belongs in.
   - Proposal = the chosen option; confidence = the model's confidence.
   - Call the local Ollaya server over HTTP if its API is usable (the CLI mentions
     `/api/decide`; verify the request shape against `ollaya.dev/docs` or the server).
     Fallback: the CLI `ollaya run pplx-decider --questions <json> --format json`
     with the state on stdin. Use a long `keepalive` so the model loads once per run.
   - If Ollaya is not running/not installed, method 2 is skipped with a warning; method 1
     results are still produced.
5. Exact duplicates: if a neighbour has the same `link`, report it as "duplicate of <id> in
   <folder>" (the maintainer decides; no delete in the plan, `db:push` cannot delete).
6. **GitHub repos** (`RAINDROP-CLEANUP.md`, "Source-code repositories"): when the bookmark
   is a `github.com/<owner>/<repo>` link, look for a filed bookmark that is probably the
   app's own page: a `Source-code:` note already citing this repo, or a non-GitHub bookmark
   whose title or domain contains the repo name. If found, the report says "GitHub repo: its
   app page looks bookmarked as <title> in <folder>; the rule is to add a `Source-code:`
   note there and send the repo to `REVIEW`". **v1 only flags it**: the plan still carries
   the normal move, and the reviewer applies the rule by hand. Proposing the note update
   is a possible v2.

### `pnpm db:classify [--method decider|vote] [--min-confidence 0.3] [--out <dir>]`

- Runs `db:embed`'s incremental step first (Unsorted items need vectors).
- Classifies every bookmark in `Unsorted`. With none, says so and exits 0.
- Writes to `data/proposals/` (gitignored), named by date:
  - `YYYY-MM-DD-unsorted.plan.json`: a `db:push` plan, one `{ bookmark_ids, collection_id }`
    per target collection, using the chosen method (default `decider`; `vote` if Ollaya is
    unavailable or `--method vote`). Bookmarks whose confidence is below `--min-confidence`
    are **left out of the plan** and stay in `Unsorted`: that is how personal links, one-off
    flights and sales, broken links and other "leave it" cases are meant to fall out. The
    default 0.3 is a starting guess; set it from `db:eval`'s confidence buckets. In mode A
    the maintainer (or agent) still edits the plan, removing or changing lines, before
    pushing.
  - `YYYY-MM-DD-unsorted.report.md`: per bookmark, lowest confidence first: title, link,
    excerpt (shortened), method 2 proposal + confidence, method 1 proposal + confidence
    (flag when they disagree), the other candidates, the 3 nearest neighbours with their
    folders, duplicate and GitHub-repo warnings, and whether it is in the plan or left in
    `Unsorted` for low confidence.
- Prints the summary and the two paths, and the next step:
  `pnpm db:push data/proposals/...plan.json`.
- The plan must pass `validatePlan` (`scripts/db/lib/push-plan.js`); run it before writing
  and fail loudly if it doesn't.

### Evaluation: `pnpm db:eval [--n 300] [--recent 100] [--seed 1] [--method both|vote]`

- **Samples** from eligible bookmarks:
  - random: `--n` bookmarks with a seeded PRNG (reproducible);
  - recent: the `--recent` most recently created filed bookmarks, which look most like
    what arrives in `Unsorted`.
- **Leave-one-out:** classify each sampled bookmark as if it were in `Unsorted`, with
  itself, and any bookmark with the same `link`, removed from its neighbours.
- **Metrics per method and per sample:**
  - exact-folder accuracy;
  - accuracy at the top level: 21 buckets, the 19 categories under `Apps & Services` plus
    the roots `Saved` and `Society`;
  - candidate recall: truth among the 5 candidates (method 2's ceiling);
  - accuracy by confidence bucket (≥ 0.9, 0.7-0.9, 0.5-0.7, 0.3-0.5, < 0.3) with counts, to
    set `--min-confidence` and to see whether a future auto-apply threshold is safe;
  - at the current `--min-confidence`: coverage (share that would enter the plan) and
    accuracy of what enters;
  - mean seconds per bookmark.
- Prints a table and writes `data/proposals/eval-YYYY-MM-DD.json` with per-item rows (id,
  truth, each method's proposal and confidence) so misses can be inspected.
- Method 2 at ~5-13 s each makes 400 items take up to ~1.5 h: print progress and an ETA,
  and allow `--method vote` for a fast run.

### Docs

- `scripts/README.md`: a section for the four commands, prerequisites (`ollama pull bge-m3`,
  Ollaya + `ollaya pull pplx-decider`) and the mode-A loop:
  `db:mirror` → `db:classify` → review report, edit plan → `db:push` → `--apply`.
- `docs/RAINDROP-CLEANUP.md`: one line in the day-to-day workflow pointing to it.
- After the first `db:eval`, record its numbers in `docs/RAINDROP-LOG.md`.

### Tests (`pnpm db:test`)

Pure functions with fixtures, no Ollama/Ollaya: embed text building and hashing; cosine
top-k; vote and confidence; candidate selection; eligibility (Unsorted, REVIEW, `!nfo`,
Trash excluded; works with REVIEW absent); `!nfo` never reaching the index, search results
or report; GitHub-repo detection; the confidence cut-off; leave-one-out exclusion including same-link duplicates; RRF fusion; FTS
query sanitising; plan building passes `validatePlan` against an in-memory mirror fixture.

## As built (2026-12-01)

Where the code differs from the design above:

- **Defaults:** `--method vote` and `--min-confidence 0.4`. The decider stays as an option; its
  model was removed from the maintainer's machine. Figures in `docs/RAINDROP-LOG.md`.
- **Embedding backend:** `llama-server` in batches when it runs, else Ollama one text per request
  with 5, 5 and 60 s attempts. Ollama 0.40.19 drops batches on this machine. `lib/embedder.js`
  picks; it stops the run if the backend goes away, and skips single failing texts until next run.
- **Vector length check** on every batch and query; it cannot tell two 1024-dimension models apart.
- **The decider runs on Ollama** (`/v1/systemone`, `kev:4b-q8_0`, `lib/decider.js`), with timeouts
  and retries. It replaced Ollaya and pplx-decider on 2026-12-01. Also added `lib/scope.js` (`!nfo`, REVIEW, Unsorted),
  `lib/llama-server.js`, `lib/embedding-store.js`, `lib/search.js`, `lib/classify-run.js`,
  `lib/classify-args.js` and `lib/eval.js`.
- **An empty plan** removes a same-day plan file, so report and plan always match.
- **Approach 3** (a reasoning LLM) was dropped because it "measures nothing new". That was wrong:
  it can be scored on the same sample with the folder hidden. Measured once, see `docs/RAINDROP-LOG.md`.

## Left to the builder

- Batch size and concurrency for embeddings; vector loading strategy (one `Float32Array`
  matrix is expected to be enough: ~47k × 1024 × 4 B ≈ 190 MB).
- Exact option labels/descriptions for the decider (keep them short; measure).
- Report formatting details.
- Whether `db:embed` also runs at the end of `db:pull` (optional, only if Ollama is up;
  must never make `db:pull` fail).
