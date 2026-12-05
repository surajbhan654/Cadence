// Same rules as backend services/task_duplicates.py (pg_trgm-style trigram
// similarity on titles), for live in-batch checks without a round trip.
export const NEAR_THRESHOLD = 0.5
export const HIGH_THRESHOLD = 0.75
export const BLOCK_THRESHOLD = 0.9

/** 'blocked' (>= 90% or the same title: can't be created) | 'high' (75-89%, red) | 'medium' (50-74%, amber) */
export const levelOf = (score, exact) => (exact || score >= BLOCK_THRESHOLD ? 'blocked'
  : score >= HIGH_THRESHOLD ? 'high' : 'medium')
export const pct = (score) => `${Math.round(score * 100)}%`

const words = (s) => (String(s || '').toLowerCase().match(/[a-z0-9]+/g) || [])

export const normalizeTitle = (s) => words(s).join(' ')

const trigrams = (s) => {
  const out = new Set()
  for (const w of words(s)) {
    const p = `  ${w} `
    for (let i = 0; i < p.length - 2; i++) out.add(p.slice(i, i + 3))
  }
  return out
}

export const titleSimilarity = (a, b) => {
  const ta = trigrams(a); const tb = trigrams(b)
  if (!ta.size || !tb.size) return 0
  let inter = 0
  for (const t of ta) if (tb.has(t)) inter++
  return inter / (ta.size + tb.size - inter)
}

/** For each [title, roomId]: the closest EARLIER item in the same room it
 *  repeats or resembles, as { index, score, exact }, else null. */
export const batchTwins = (items) => items.map(([title, room], i) => {
  let best = null
  for (let j = 0; j < i; j++) {
    const [other, otherRoom] = items[j]
    if (room !== otherRoom) continue
    const exact = !!normalizeTitle(title) && normalizeTitle(title) === normalizeTitle(other)
    const score = exact ? 1 : titleSimilarity(title, other)
    if ((exact || score >= NEAR_THRESHOLD) && (!best || score > best.score)) best = { index: j, score, exact, level: levelOf(score, exact) }
  }
  return best
})
