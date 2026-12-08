/** Matches a YAML frontmatter block at the start of a page. */
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/

/** Number of lines occupied by the frontmatter of a page; 0 without frontmatter. */
export function frontmatterLines(source: string) {
  const match = source.match(FRONTMATTER)
  return match ? match[0].replace(/\r?\n$/, '').split('\n').length : 0
}

/**
 * Tracks fenced code blocks line by line. `next(line)` returns whether the line belongs to a
 * fenced code block, including its opening and closing fences. Fences may be indented, as in
 * list items; an unclosed fence extends to the end of the input.
 */
export function fenceTracker() {
  let fence: { char: string; size: number } | undefined
  return {
    next(line: string) {
      const match = line.match(/^\s*(?:>\s*)*(`{3,}|~{3,})(.*)$/)
      if (fence) {
        if (match && match[1][0] === fence.char && match[1].length >= fence.size && !match[2].trim()) fence = undefined
        return true
      }
      // An info string of a backtick fence must not contain backticks.
      if (match && !(match[1][0] === '`' && match[2].includes('`'))) {
        fence = { char: match[1][0], size: match[1].length }
        return true
      }
      return false
    },
  }
}

/** Level of an ATX heading line, or 0. */
export function atxLevel(line: string) {
  const match = line.match(/^ {0,3}(#{1,6})(?:[ \t]|$)/)
  return match ? match[1].length : 0
}

/** Returns the length of the longest run of a character in a text. */
export function longestRun(text: string, char: string) {
  let max = 0
  for (const match of text.matchAll(new RegExp(`\\${char}+`, 'g'))) max = Math.max(max, match[0].length)
  return max
}
