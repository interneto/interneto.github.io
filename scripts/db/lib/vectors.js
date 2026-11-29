// In-memory vector index: one Float32Array matrix, brute-force cosine (vectors are L2-normalised,
// so cosine is a dot product). ~47k x 1024 dims is ~190 MB and a query takes tens of milliseconds.

/** Float32Array -> bytes for a SQLite BLOB. */
export function toBlob(v) {
  return new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength))
}

/** SQLite BLOB bytes -> a fresh Float32Array (a copy, never a view on the blob's buffer). */
export function fromBlob(b) {
  const bytes = Uint8Array.from(b)
  return new Float32Array(bytes.buffer)
}

/** L2-normalised copy; a zero vector stays zero. */
export function normalize(v) {
  const out = Float32Array.from(v)
  let sum = 0
  for (const x of out) sum += x * x
  const norm = Math.sqrt(sum)
  if (norm > 0) for (let i = 0; i < out.length; i++) out[i] /= norm
  return out
}

/** @param {{id:number, vec:Float32Array}[]} entries */
export function buildIndex(entries) {
  const dims = entries.length ? entries[0].vec.length : 0
  const matrix = new Float32Array(entries.length * dims)
  entries.forEach((e, i) => matrix.set(e.vec, i * dims))
  return { ids: entries.map((e) => e.id), dims, matrix }
}

/** The k most similar ids, best first. `accept(id)` filters candidates before ranking. */
export function topK(index, query, k, accept = () => true) {
  const { ids, dims, matrix } = index
  const best = [] // kept sorted desc, at most k long
  for (let i = 0; i < ids.length; i++) {
    if (!accept(ids[i])) continue
    let sim = 0
    const off = i * dims
    for (let d = 0; d < dims; d++) sim += matrix[off + d] * query[d]
    if (best.length === k && sim <= best[k - 1].sim) continue
    let at = best.length
    while (at > 0 && best[at - 1].sim < sim) at--
    best.splice(at, 0, { id: ids[i], sim })
    if (best.length > k) best.pop()
  }
  return best
}
