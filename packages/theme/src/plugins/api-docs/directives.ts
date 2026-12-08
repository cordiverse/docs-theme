import { atxLevel, fenceTracker, frontmatterLines } from './markdown.ts'

/** An `::: api <entry id>` directive of a page. */
export interface Directive {
  /** The entry id as written after `api`, trimmed. */
  id: string
  /** 0-based index of the opening line. */
  start: number
  /** 0-based index of the closing line. */
  end: number
  /** Heading level of the generated entry. */
  level: number
  /** The hand-written Markdown between the opening and closing lines. */
  body: string
}

export interface DirectiveError {
  /** 1-based line. */
  line: number
  message: string
}

const OPEN = /^ {0,3}(:{3,})\s*api(?:\s+(.*?))?\s*$/
const CONTAINER_OPEN = /^\s*:{3,}\s*\S/
const CONTAINER_CLOSE = /^\s*(:{3,})\s*$/
const SETEXT = /^ {0,3}(=+|-+)\s*$/
/** Lines that cannot be the text of a setext heading. */
const NOT_PARAGRAPH = /^\s*$|^ {0,3}(?:[>#|<]|[-+*]\s|\d+[.)]\s|:{3,})|^ {4}/

/**
 * Returns the `::: api` directives of a page, ignoring the frontmatter and fenced code blocks.
 *
 * - The opening line is `::: api <entry id>` (indented by at most 3 spaces); everything after
 *   `api` is the entry id.
 * - The closing line is a line of at least as many colons as the opening one. Containers
 *   opened and closed inside the body, such as `::: tip`, are nested.
 * - The heading level of a directive is one more than the level of the nearest preceding
 *   ATX or setext heading outside code blocks and directive bodies, clamped to 2–6.
 *   A directive whose entry is a member of the entry of an earlier directive under the same
 *   heading is nested one level below it, e.g. `Context#use` below `Context`.
 */
export function parseDirectives(source: string): { directives: Directive[]; errors: DirectiveError[] } {
  const lines = source.split('\n').map(line => line.replace(/\r$/, ''))
  const directives: Directive[] = []
  const errors: DirectiveError[] = []
  const fences = fenceTracker()
  let level = 1
  let current: { id: string; start: number; size: number; depth: number; level: number } | undefined
  let previous = ''
  // Directives under the current heading that may contain later ones, innermost last.
  let owners: { id: string; level: number }[] = []

  for (let index = frontmatterLines(source); index < lines.length; index++) {
    const line = lines[index]
    const code = fences.next(line)
    if (current) {
      if (code) continue
      const close = line.match(CONTAINER_CLOSE)
      if (close && current.depth) {
        current.depth--
      } else if (close && close[1].length >= current.size) {
        const body = lines.slice(current.start + 1, index).join('\n')
        directives.push({ id: current.id, start: current.start, end: index, level: current.level, body })
        current = undefined
        previous = ''
      } else if (CONTAINER_OPEN.test(line)) {
        current.depth++
      }
      continue
    }
    if (code) {
      previous = ''
      continue
    }
    const open = line.match(OPEN)
    if (open) {
      const id = open[2] ?? ''
      if (!id) errors.push({ line: index + 1, message: 'missing entry id, expected "::: api <entry id>"' })
      while (owners.length && !isMember(id, owners[owners.length - 1].id)) owners.pop()
      const base = Math.max(2, level + 1)
      const nested = owners.length ? owners[owners.length - 1].level + 1 : base
      current = { id, start: index, size: open[1].length, depth: 0, level: Math.min(6, nested) }
      if (id) owners.push({ id, level: nested })
      continue
    }
    const atx = atxLevel(line)
    if (atx) {
      level = atx
      owners = []
    } else if (SETEXT.test(line) && previous && !NOT_PARAGRAPH.test(previous)) {
      level = line.trim()[0] === '=' ? 1 : 2
      owners = []
      previous = ''
      continue
    }
    previous = atx ? '' : line
  }
  if (current) errors.push({ line: current.start + 1, message: `"::: api ${current.id}" is not closed` })
  return { directives: directives.filter(directive => directive.id), errors }
}

/** Whether entry `id` is a (possibly nested) member of entry `owner`, such as `m:A.B#c` of `m:A`. */
function isMember(id: string, owner: string) {
  return id.length > owner.length && id.startsWith(owner) && '#.'.includes(id[owner.length])
}
