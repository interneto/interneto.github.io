import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openStore, syncEmbeddings, loadIndex } from './embedding-store.js'

const bm = (id, title, extra = {}) => ({ id, title, link: `https://${id}.dev`, domain: `${id}.dev`, excerpt: '', note: '', created: '', collection_id: 1, path: 'A', ...extra })

/** A fake embedder: a 3-dim vector from the text length, recording every batch it gets. */
function fakeEmbed() {
  const calls = []
  const embed = async (texts) => {
    calls.push(texts)
    return texts.map((t) => [t.length, 1, 0])
  }
  return { embed, calls, texts: () => calls.flat() }
}

const rowCount = (store) => store.prepare('SELECT count(*) AS n FROM embeddings').get().n

test('first sync embeds every bookmark; a second sync with no changes embeds nothing', async () => {
  const store = openStore(':memory:')
  const books = [bm(1, 'One'), bm(2, 'Two'), bm(3, 'Three')]
  const f = fakeEmbed()
  assert.deepEqual(await syncEmbeddings(store, books, f.embed, { model: 'm' }), { embedded: 3, deleted: 0, kept: 0, failed: 0 })
  const again = fakeEmbed()
  assert.deepEqual(await syncEmbeddings(store, books, again.embed, { model: 'm' }), { embedded: 0, deleted: 0, kept: 3, failed: 0 })
  assert.equal(again.calls.length, 0)
})

test('a changed bookmark is re-embedded alone; a removed one is deleted', async () => {
  const store = openStore(':memory:')
  await syncEmbeddings(store, [bm(1, 'One'), bm(2, 'Two'), bm(3, 'Three')], fakeEmbed().embed, { model: 'm' })
  const f = fakeEmbed()
  const res = await syncEmbeddings(store, [bm(1, 'One changed'), bm(2, 'Two')], f.embed, { model: 'm' })
  assert.deepEqual(res, { embedded: 1, deleted: 1, kept: 1, failed: 0 })
  assert.deepEqual(f.texts(), ['One changed\n1.dev'])
  assert.equal(rowCount(store), 2)
})

test('a different model re-embeds everything and is recorded in meta', async () => {
  const store = openStore(':memory:')
  await syncEmbeddings(store, [bm(1, 'One'), bm(2, 'Two')], fakeEmbed().embed, { model: 'm' })
  const f = fakeEmbed()
  const res = await syncEmbeddings(store, [bm(1, 'One'), bm(2, 'Two')], f.embed, { model: 'other' })
  assert.equal(res.embedded, 2)
  assert.equal(store.prepare("SELECT value FROM meta WHERE key = 'model'").get().value, 'other')
  assert.equal(store.prepare("SELECT value FROM meta WHERE key = 'dims'").get().value, '3')
})

test('a failing batch keeps the batches already committed', async () => {
  const store = openStore(':memory:')
  let n = 0
  const flaky = async (texts) => {
    if (++n === 2) throw new Error('Ollama went away')
    return texts.map(() => [1, 0, 0])
  }
  await assert.rejects(syncEmbeddings(store, [bm(1, 'One'), bm(2, 'Two')], flaky, { model: 'm', batchSize: 1 }), /went away/)
  assert.equal(rowCount(store), 1)
})

test('a text the embedder could not embed (null) is skipped, counted, and retried on the next sync', async () => {
  const store = openStore(':memory:')
  const books = [bm(1, 'One'), bm(2, 'Two'), bm(3, 'Three')]
  const skipTwo = async (texts) => texts.map((t) => (t.startsWith('Two') ? null : [t.length, 1, 0]))
  assert.deepEqual(await syncEmbeddings(store, books, skipTwo, { model: 'm' }), { embedded: 2, deleted: 0, kept: 0, failed: 1 })
  assert.equal(rowCount(store), 2)
  const f = fakeEmbed()
  assert.deepEqual(await syncEmbeddings(store, books, f.embed, { model: 'm' }), { embedded: 1, deleted: 0, kept: 2, failed: 0 })
  assert.deepEqual(f.texts(), ['Two\n2.dev'])
})

test('a vector whose length differs from the index refuses the batch (another model on the port)', async () => {
  const store = openStore(':memory:')
  await syncEmbeddings(store, [bm(1, 'One')], fakeEmbed().embed, { model: 'm' })
  const wrongDims = async (texts) => texts.map(() => [1, 2, 3, 4])
  await assert.rejects(syncEmbeddings(store, [bm(1, 'One'), bm(2, 'Two')], wrongDims, { model: 'm' }), /4-dimension vectors but the index holds 3/)
  assert.equal(rowCount(store), 1)
  const mixed = async (texts) => texts.map((t, i) => (i ? [1, 2] : [1, 2, 3]))
  await assert.rejects(syncEmbeddings(openStore(':memory:'), [bm(1, 'One'), bm(2, 'Two')], mixed, { model: 'm' }), /2-dimension vectors but the index holds 3/)
})

test('the embedder never receives an empty string', async () => {
  const store = openStore(':memory:')
  const f = fakeEmbed()
  await syncEmbeddings(store, [bm(9, '', { domain: '' })], f.embed, { model: 'm' })
  assert.deepEqual(f.texts(), ['https://9.dev'])
})

test('loadIndex returns normalised vectors only for ids in the given bookmarks', async () => {
  const store = openStore(':memory:')
  await syncEmbeddings(store, [bm(1, 'One'), bm(2, 'Two')], fakeEmbed().embed, { model: 'm' })
  const index = loadIndex(store, [bm(2, 'Two')])
  assert.deepEqual(index.ids, [2])
  assert.equal(index.dims, 3)
  const len = Math.hypot(...index.matrix)
  assert.ok(Math.abs(len - 1) < 1e-6)
})
