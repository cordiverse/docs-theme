import { walkTree } from './tree.ts'
import type { TreeNode } from './types.ts'
import { canonicalize } from './url.ts'

export interface Suggestion {
  url: string
  title: string
  score: number
}

const segmentsOf = (url: string) => url.toLowerCase().split('/').filter(Boolean)
const tokenize = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(token => token.length >= 2)

function levenshtein(a: string, b: string): number {
  if (!a.length) return b.length
  if (!b.length) return a.length
  const row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const current = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1))
      previous = current
    }
  }
  return row[b.length]
}

/** Similarity of two URL segments: equal, containing, shared tokens, or a small edit distance. */
function segmentScore(target: string, candidate: string): number {
  if (target === candidate) return 100
  if (target.includes(candidate) || candidate.includes(target)) return 60
  const tokens = tokenize(candidate)
  let score = tokenize(target).filter(token => tokens.includes(token)).length * 20
  if (target[0] === candidate[0] && Math.abs(target.length - candidate.length) <= 2 && levenshtein(target, candidate) <= 2) {
    score += 35
  }
  return score
}

/** Matches each remaining target segment to the most similar unused, unequal candidate segment. */
function renamedScore(target: string[], candidate: string[]): number {
  const used = new Set<number>()
  let total = 0
  for (const segment of target) {
    let best = 0, bestIndex = -1
    candidate.forEach((other, index) => {
      if (used.has(index) || other === segment) return
      const score = segmentScore(segment, other)
      if (score > best) [best, bestIndex] = [score, index]
    })
    if (bestIndex >= 0) {
      used.add(bestIndex)
      total += best
    }
  }
  return total * 0.6
}

/**
 * Scores a candidate page for a missing URL. In descending weight:
 * - the common segment prefix (100 per segment);
 * - the target being a prefix of the candidate (+40), or the candidate of the target (+15);
 * - equal segments after the common prefix (30 per segment);
 * - renamed segments after the common prefix;
 * - the similarity of the last segments;
 * - target tokens in the candidate title (10 per token).
 */
export function scorePage(target: string, url: string, title: string): number {
  const targetSegments = segmentsOf(target), segments = segmentsOf(url)
  let common = 0
  while (common < targetSegments.length && common < segments.length && targetSegments[common] === segments[common]) common++
  let score = common * 100
  if (common === targetSegments.length && segments.length > common) score += 40
  if (common === segments.length && common > 0 && targetSegments.length > common) score += 15
  const restTarget = targetSegments.slice(common), rest = segments.slice(common)
  score += restTarget.filter(segment => rest.includes(segment)).length * 30
  score += renamedScore(restTarget, rest)
  const last = targetSegments.at(-1), lastCandidate = segments.at(-1)
  if (last && lastCandidate) score += segmentScore(last, lastCandidate)
  const lowerTitle = title.toLowerCase()
  for (const token of tokenize(target)) {
    if (lowerTitle.includes(token)) score += 10
  }
  return score
}

/** Returns pages of the tree similar to a missing URL, by score and then tree order. */
export function suggestPages(attempted: string, tree: TreeNode[], limit = 10): Suggestion[] {
  const target = canonicalize(attempted)
  if (target === '/' || target === '/404') return []
  const result: (Suggestion & { position: number })[] = []
  const seen = new Set<string>()
  let position = 0
  for (const node of walkTree(tree)) {
    position++
    const url = node.url
    if (!url || url === '/' || url === target || seen.has(url)) continue
    seen.add(url)
    const score = scorePage(target, url, node.title)
    if (score > 0) result.push({ url, title: node.title, score, position })
  }
  return result
    .sort((a, b) => b.score - a.score || a.position - b.position)
    .slice(0, limit)
    .map(({ position: _, ...suggestion }) => suggestion)
}
