// The text embedded for one bookmark (see docs/superpowers/specs/2026-11-29-semantic-search-classifier-design.md).
// Never the folder path: Unsorted bookmarks have none, and db:eval must not see the answer.

import { createHash } from 'node:crypto'

/** Title, domain, excerpt and note, one per line, empty parts skipped; the link if all are empty. */
export function embedText(b) {
  const text = [b.title, b.domain, b.excerpt, b.note]
    .map((part) => (part ?? '').trim())
    .filter(Boolean)
    .join('\n')
  return text || b.link
}

/** sha256 hex of `text`: stored next to each vector so changed bookmarks get re-embedded. */
export function textHash(text) {
  return createHash('sha256').update(text).digest('hex')
}
