# Raindrop cleanup — runbook

Goal: every bookmark in the folder where it fits best, in a tree with one clear axis per level. The site is generated from the library, so a clean library gives clean category pages. Open work is in the AgenticHub roadmap (`AgenticHub/workspaces-dashboard/working/ROADMAP.md`); history is in `git log`.

## Hard rules

1. **Never delete** anything: bookmarks, collections, tags, highlights. Never call `merge_collections` (it deletes the sources). The maintainer deletes, in the app.
2. Merging means moving every bookmark to the target and listing the emptied collection for the maintainer.
3. Renaming, reparenting, moving and creating collections are allowed. Reuse an existing collection before creating one.
4. Edit a link, note or tag only where a rule here calls for it. Verify a new link before applying it, and send it with `pnpm db:push`, which saves the old values in an undo plan.
5. Doubts stay in `Unsorted`, with a comment appended to the note. A bookmark that is already filed stays put and is listed in the report. `REVIEW` is the maintainer's; if it does not exist, do not recreate it.
6. **Off limits:** the roots `!nfo` (id `19044358`) and `.` (id `71411789`). Do not touch or list them.
7. Verify every batch before reporting it done.

`.claude/settings.local.json` (gitignored) must deny `delete_bookmarks`, `delete_collections` and `merge_collections`, for both `mcp__raindrop__*` and `mcp__claude_ai_Raindrop_io__*`. The maintainer edits that file by hand.

## Setup

- Account is Pro: MCP search, broken-link flags and `find_misplaced_bookmarks` / `find_mistagged_bookmarks` work. They give false positives: check before acting.
- MCP server: `claude mcp add --transport http raindrop https://api.raindrop.io/rest/v2/ai/mcp`, then `/mcp` to authenticate.
- Scripts need `RAINDROP_TOKEN` in `.env` (gitignored): <https://app.raindrop.io/settings/integrations> → Create new app → Create test token. The same token is the repository secret for `.github/workflows/raindrop-sync.yml`.
- Ids: Unsorted `-1`, Trash `-99`, `Apps & Services` `32372311`, `Saved` `63994454`, `Society` `19046155`.
- Commands (mirror, push, classify, search): [`scripts/README.md`](../scripts/README.md). Reports and undo plans go to `data/proposals/` (local).

## Where a bookmark goes

- **Day to day:** `pnpm db:mirror`, `pnpm db:classify`, review the report and plan, `pnpm db:push`.
- **AI is a purpose, not a feature:** chatbots, generators, model platforms and agents (coding agents included) go to `AI Tools & Services`; a language's IDE, build tool or framework goes to `Development`.
- `Saved` holds content; `Society` holds entities.
- **Dead links:** tag `Web: Discontinued` and list them for the maintainer.

### Source-code repositories

1. If the software has a web page, the page is the bookmark, and its note carries `Source-code: <url>` (several repos comma-separated).
2. A web page is its own site, `.github.io` included, and normally a deployed app, judged by quality. A store listing, forum thread or SourceForge page is not one.
3. If the page is not bookmarked, change the repo bookmark's link to it. If it is, add the note there and list the repo bookmark as a duplicate.
4. A repo with no web page is classified by what the software does.
5. Non-software repos follow their content: profiles to `Society > Portfolio`, tutorials and exercises to `Saved > Content > Source-Code > Coding Content`.

## Shaping the tree

Read a sample of a folder's bookmarks before renaming, moving or merging anything.

1. One axis per level: all formats, or all topics, never mixed.
2. Aim for 5–15 children per folder.
3. Split only at 40 or more items, when each new child gets at least 8.
4. Fold a folder of 3 items or fewer into a sibling that already covers it.
5. No near-duplicate siblings.
6. Flatten single-child chains, unless siblings are clearly on the way.
7. Loose bookmarks next to subfolders are fine if none of the subfolders fits them.
8. Names are the shortest label that predicts the content, in English and Title Case (`scripts/raindrop-titlecase.py`).
9. Depth at most 5 from each root (known exception: `Business & Commerce > Enterprises > Commerce Company`).
