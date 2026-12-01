// Reads a fetch Response as JSON, with a readable error when it is something else (a proxy page...).
export async function readJson(res, what) {
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${what}: HTTP ${res.status}, the answer is not JSON: ${text.slice(0, 80)}`)
  }
}
