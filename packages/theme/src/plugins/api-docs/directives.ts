import { fenceTracker, frontmatterLines } from './markdown.ts'

/** An `::: api <entry id>` directive of a page. */
export interface Directive {
  /** The entry id as written after `api` and the mode, trimmed. */
  id: string
  /**
   * The mode written before the entry id, if any:
   * - `flat`: `::: api flat <entry id>` documents the declaration that is the subject of the
   *   page, and groups its members under headings of the page;
   * - `code`: `::: api code <entry id>` shows the declaration of a type alias as code.
   */
  mode?: DirectiveMode
  /** 0-based index of the opening line. */
  start: number
  /** 0-based index of the closing line. */
  end: number
  /** The hand-written Markdown between the opening and closing lines. */
  body: string
}

export type DirectiveMode = 'flat' | 'code'

export interface DirectiveError {
  /** 1-based line. */
  line: number
  message: string
}

const OPEN = /^ {0,3}(:{3,})\s*api(?:\s+(.*?))?\s*$/
const CONTAINER_OPEN = /^\s*:{3,}\s*\S/
const CONTAINER_CLOSE = /^\s*(:{3,})\s*$/

/**
 * Returns the `::: api` directives of a page, ignoring the frontmatter and fenced code blocks.
 *
 * - The opening line is `::: api <entry id>` or `::: api <mode> <entry id>` (indented by at
 *   most 3 spaces), where the mode is `flat` or `code`; everything after `api` and the mode is
 *   the entry id. Entry ids contain `:`, so a mode is not an entry id.
 * - The closing line is a line of at least as many colons as the opening one. Containers
 *   opened and closed inside the body, such as `::: tip`, are nested.
 */
export function parseDirectives(source: string): { directives: Directive[]; errors: DirectiveError[] } {
  const lines = source.split('\n').map(line => line.replace(/\r$/, ''))
  const directives: Directive[] = []
  const errors: DirectiveError[] = []
  const fences = fenceTracker()
  let current: { id: string; mode?: DirectiveMode; start: number; size: number; depth: number } | undefined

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
        directives.push({ id: current.id, ...current.mode ? { mode: current.mode } : {}, start: current.start, end: index, body })
        current = undefined
      } else if (CONTAINER_OPEN.test(line)) {
        current.depth++
      }
      continue
    }
    if (code) continue
    const open = line.match(OPEN)
    if (open) {
      const mode = (open[2] ?? '').match(/^(flat|code)(?:\s+(.*))?$/)
      const id = (mode ? mode[2] : open[2]) ?? ''
      if (!id) errors.push({ line: index + 1, message: 'missing entry id, expected "::: api <entry id>"' })
      current = { id, mode: mode?.[1] as DirectiveMode | undefined, start: index, size: open[1].length, depth: 0 }
    }
  }
  if (current) errors.push({ line: current.start + 1, message: `"::: api ${current.id}" is not closed` })
  return { directives: directives.filter(directive => directive.id), errors }
}
