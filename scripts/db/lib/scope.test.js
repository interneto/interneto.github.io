import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { writeRaindropDb } from './raindrop-db.js'
import { REVIEW_ID, UNSORTED_ID, isOffLimitsPath, readBookmarks, reviewCollectionIds, isEligibleNeighbour, topLevel } from './scope.js'

function mirror({ withReview = true } = {}) {
  const db = new DatabaseSync(':memory:')
  const collections = [
    { _id: 1, title: 'Apps & Services' },
    { _id: 2, title: 'Gaming', parent: { $id: 1 } },
    { _id: 3, title: 'Puzzle', parent: { $id: 2 } },
    { _id: 4, title: 'Saved' },
    { _id: 7, title: '!nfo' },
    { _id: 8, title: 'Inner', parent: { $id: 7 } },
  ]
  if (withReview) collections.push({ _id: REVIEW_ID, title: 'REVIEW' }, { _id: 5, title: 'Old', parent: { $id: REVIEW_ID } })
  writeRaindropDb(db, {
    collections,
    raindrops: [
      { _id: 100, link: 'https://lollop.io', title: 'Lollop', excerpt: 'puzzles', collection: { $id: 3 } },
      { _id: 101, link: 'https://new.dev', title: 'New', collection: { $id: -1 } },
      { _id: 102, link: 'https://secret.dev', title: 'Secret', collection: { $id: 8 } },
      { _id: 103, link: 'https://top.dev', title: 'Top', collection: { $id: 7 } },
      { _id: 104, link: 'https://saved.dev', title: 'Saved one', collection: { $id: 4 } },
      ...(withReview ? [{ _id: 105, link: 'https://old.dev', title: 'Old', collection: { $id: 5 } }] : []),
    ],
  })
  return db
}

test('isOffLimitsPath matches the !nfo root and its subtree only', () => {
  assert.equal(isOffLimitsPath('!nfo'), true)
  assert.equal(isOffLimitsPath('!nfo / Inner'), true)
  assert.equal(isOffLimitsPath('!nfoo'), false)
  assert.equal(isOffLimitsPath('Saved / !nfo'), false)
})

test('readBookmarks never returns !nfo bookmarks and includes Unsorted', () => {
  const rows = readBookmarks(mirror())
  const ids = rows.map((b) => b.id).sort()
  assert.deepEqual(ids, [100, 101, 104, 105])
  const unsorted = rows.find((b) => b.id === 101)
  assert.equal(unsorted.collection_id, UNSORTED_ID)
  assert.equal(unsorted.path, 'Unsorted')
  assert.equal(unsorted.excerpt, '')
  assert.equal(unsorted.note, '')
})

test('reviewCollectionIds holds REVIEW and its descendants, or nothing when REVIEW is absent', () => {
  assert.deepEqual([...reviewCollectionIds(mirror())].sort((a, b) => a - b), [5, REVIEW_ID])
  assert.equal(reviewCollectionIds(mirror({ withReview: false })).size, 0)
})

test('isEligibleNeighbour rejects Unsorted and REVIEW, accepts filed bookmarks', () => {
  const db = mirror()
  const review = reviewCollectionIds(db)
  const byId = new Map(readBookmarks(db).map((b) => [b.id, b]))
  assert.equal(isEligibleNeighbour(byId.get(101), review), false)
  assert.equal(isEligibleNeighbour(byId.get(105), review), false)
  assert.equal(isEligibleNeighbour(byId.get(100), review), true)
  assert.equal(isEligibleNeighbour(byId.get(104), review), true)
})

test('topLevel is the category under Apps & Services, else the root', () => {
  assert.equal(topLevel('Apps & Services / Gaming / Puzzle'), 'Gaming')
  assert.equal(topLevel('Saved / Content'), 'Saved')
  assert.equal(topLevel('Society'), 'Society')
})
