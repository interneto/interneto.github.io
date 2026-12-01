import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { ftsQuery, rrf, parseArgs, matchesFilters } from './search.js'

test('ftsQuery quotes every word and ORs them, dropping FTS5 syntax', () => {
  assert.equal(ftsQuery('web que "compara" modelos: Jev*, (AND)'), '"web" OR "que" OR "compara" OR "modelos" OR "Jev" OR "AND"')
})

test('ftsQuery keeps accents and returns null when there are no words', () => {
  assert.equal(ftsQuery('canción'), '"canción"')
  assert.equal(ftsQuery('?? !!'), null)
  assert.equal(ftsQuery('a - b'), null)
})

test('ftsQuery output is valid FTS5 for hostile input', () => {
  const db = new DatabaseSync(':memory:')
  db.exec("CREATE VIRTUAL TABLE t USING fts5(x); INSERT INTO t VALUES ('Jev decision index')")
  for (const q of ['web que "compara" modelos: Jev*, (AND)', 'NEAR(a b) OR -c', 'title:x ^y', 'canción']) {
    assert.doesNotThrow(() => db.prepare('SELECT rowid FROM t WHERE t MATCH ?').all(ftsQuery(q)), q)
  }
})

test('rrf fuses ranked lists: items high in both win', () => {
  assert.deepEqual(rrf([[1, 2, 3], [3, 1]]).map((r) => r.id), [1, 3, 2])
})

test('matchesFilters applies --since on created and --folder as a case-insensitive path substring', () => {
  const b = { created: '2026-09-01T10:00:00.000Z', path: 'Apps & Services / Gaming / Puzzle' }
  assert.equal(matchesFilters(b, { since: '2026-09' }), true)
  assert.equal(matchesFilters({ ...b, created: '2026-08-31T23:59:59.000Z' }, { since: '2026-09' }), false)
  assert.equal(matchesFilters(b, { since: '2026-09-02' }), false)
  assert.equal(matchesFilters(b, { folder: 'gaming' }), true)
  assert.equal(matchesFilters(b, { folder: 'office' }), false)
  assert.equal(matchesFilters(b, {}), true)
})

test('parseArgs reads the query and flags, and refuses a missing query', () => {
  assert.deepEqual(parseArgs(['web que compara', '--since', '2026-09', '--folder', 'AI', '--limit', '5']), { query: 'web que compara', since: '2026-09', folder: 'AI', limit: 5 })
  assert.deepEqual(parseArgs(['x']), { query: 'x', since: undefined, folder: undefined, limit: 20 })
  assert.throws(() => parseArgs([]), /Usage: pnpm db:search "<query>" \[--since YYYY-MM\[-DD\]\] \[--folder <text>\] \[--limit N\]/)
  assert.throws(() => parseArgs(['x', '--since', 'last week']), /--since/)
})
