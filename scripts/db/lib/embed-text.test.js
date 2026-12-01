import { test } from 'node:test'
import assert from 'node:assert/strict'
import { embedText, textHash } from './embed-text.js'

test('embedText joins title, domain, excerpt and note, trimmed, skipping empty parts', () => {
  const b = { title: 'Lollop', domain: 'lollop.io', excerpt: ' Roll up walls ', note: '', link: 'https://lollop.io/', path: 'Apps & Services / Gaming' }
  assert.equal(embedText(b), 'Lollop\nlollop.io\nRoll up walls')
})

test('embedText never includes the folder path', () => {
  const b = { title: 'X', domain: 'x.dev', excerpt: '', note: '', link: 'https://x.dev', path: 'Apps & Services / Secret Folder' }
  assert.doesNotMatch(embedText(b), /Secret Folder/)
})

test('embedText falls back to the link when every text part is empty', () => {
  const b = { title: '', domain: '', excerpt: null, note: '  ', link: 'https://only.link/page' }
  assert.equal(embedText(b), 'https://only.link/page')
})

test('textHash is sha256 hex', () => {
  assert.equal(textHash('a'), 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb')
})
