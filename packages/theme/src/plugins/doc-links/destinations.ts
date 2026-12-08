import MarkdownIt from 'markdown-it'
import type StateBlock from 'markdown-it/lib/rules_block/state_block.mjs'
import type StateInline from 'markdown-it/lib/rules_inline/state_inline.mjs'

/** A link destination in a Markdown source. */
export interface Destination {
  /** Destination as written, with character references decoded for HTML attributes. */
  href: string
  /** 1-based source line. */
  line: number
  /**
   * UTF-16 offsets of the destination text in the source:
   * - present when the destination is located exactly;
   * - absent when the parsed text cannot be mapped back to the source.
   */
  start?: number
  end?: number
  /** The destination is an HTML attribute value, whose replacement must be escaped. */
  html?: boolean
  /** The destination is an autolink `<scheme:...>`, which has no separate label. */
  automatic?: boolean
}

interface Located { start: number; end: number; href: string; html?: boolean; automatic?: boolean }
interface Definition extends Located { content: string; bounds: [number, number] }
interface Environment { definitions: Definition[] }

type Rule<T> = (state: T, ...args: any[]) => boolean
type RulerInternals<T> = { __rules__: { name: string; fn: Rule<T> }[] }

const md = new MarkdownIt({ html: true })

function original<T>(ruler: unknown, name: string): Rule<T> {
  const rule = (ruler as RulerInternals<T>).__rules__.find(rule => rule.name === name)
  if (!rule) throw new Error(`markdown-it rule "${name}" not found`)
  return rule.fn
}

/** Parses a destination with markdown-it's own parser, preserving labels, titles and delimiters. */
function destinationAt(content: string, start: number, max = content.length): Located | undefined {
  while (start < max && /[\t\n ]/.test(content[start])) start++
  const parsed = md.helpers.parseLinkDestination(content, start, max)
  if (!parsed.ok) return
  const angle = content[start] === '<'
  return { start: start + Number(angle), end: parsed.pos - Number(angle), href: parsed.str }
}

// Record the destination offsets of inline links, images, autolinks and inline HTML.
for (const name of ['link', 'image', 'html_inline', 'autolink']) {
  const rule = original<StateInline>(md.inline.ruler, name)
  md.inline.ruler.at(name, (state: StateInline, silent: boolean) => {
    const start = state.pos, count = state.tokens.length
    const ok = rule(state, silent)
    if (!ok || silent) return ok
    const token = state.tokens.slice(count).find(t => ['link_open', 'image', 'html_inline'].includes(t.type))
    if (!token) return ok
    if (token.type === 'html_inline') {
      token.meta = { ...token.meta, sourceStart: start }
      return ok
    }
    if (name === 'autolink') {
      token.meta = { ...token.meta, destination: { start, end: state.pos, href: token.attrGet('href')!, automatic: true } }
      return ok
    }
    const image = token.type === 'image'
    const labelEnd = md.helpers.parseLinkLabel(state, start + Number(image), !image)
    // Reference links have no inline destination; their definitions are recorded below.
    if (labelEnd < 0 || state.src[labelEnd + 1] !== '(') return ok
    const destination = destinationAt(state.src, labelEnd + 2, state.pos)
    if (destination && destination.end < state.pos
      && md.normalizeLink(destination.href) === token.attrGet(image ? 'src' : 'href')) {
      token.meta = { ...token.meta, destination }
    }
    return ok
  })
}

// Reference definitions leave no tokens. Record those accepted by the block parser,
// including definitions inside lists and block quotes.
const reference = original<StateBlock>(md.block.ruler, 'reference')
md.block.ruler.at('reference', (state: StateBlock, startLine: number, endLine: number, silent: boolean) => {
  const ok = reference(state, startLine, endLine, silent)
  if (!ok || silent) return ok
  const parts: string[] = []
  for (let line = startLine; line < state.line; line++) {
    parts.push(state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]))
  }
  const content = parts.join('\n')
  let end = 1
  while (end < content.length && content[end] !== ']') end += content[end] === '\\' ? 2 : 1
  const destination = destinationAt(content, end + 2)
  if (destination) (state.env as Environment).definitions.push({ ...destination, content, bounds: [startLine, state.line] })
  return ok
})

/** Returns static `href` and `src` attributes; code, comments and Vue bindings are not interpreted. */
function htmlDestinations(content: string): Located[] {
  const result: Located[] = []
  const tags = /<!--[\s\S]*?-->|<(pre|code|script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<([a-z][\w-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi
  for (const tag of content.matchAll(tags)) {
    if (!tag[2]) continue
    for (const attr of tag[0].matchAll(/\s(href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      const raw = attr[2] ?? attr[3] ?? attr[4]
      const valueStart = attr[0].indexOf('=') + 1
      const start = tag.index + attr.index + valueStart + attr[0].slice(valueStart).indexOf(raw)
      result.push({ start, end: start + raw.length, href: md.utils.unescapeAll(raw), html: true })
    }
  }
  return result
}

/** Blanks YAML frontmatter without shifting line numbers. */
function maskFrontmatter(source: string) {
  return source.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, fm => fm.replace(/[^\r\n]/g, ' '))
}

/**
 * Maps offsets of parsed content back to the source lines within `bounds`.
 * Parsed content omits list and block quote prefixes and unescapes `\|` in table cells;
 * per-line cursors disambiguate repeated contents.
 */
function sourceMap(content: string, bounds: [number, number], lines: string[], offsets: number[], cursors: Map<number, number>): number[] | null {
  const positions: number[] = []
  let line = bounds[0]
  for (const part of content.split('\n')) {
    let matched = false
    for (; line < bounds[1]; line++) {
      const raw = lines[line].replace(/\r$/, '')
      let index = raw.indexOf(part, cursors.get(line) ?? 0)
      let columns = Array.from({ length: raw.length }, (_, i) => i)
      if (index < 0) {
        columns = []
        let unescaped = ''
        for (let i = 0; i < raw.length; i++) {
          if (raw[i] === '\\' && raw[i + 1] === '|') i++
          columns.push(i)
          unescaped += raw[i]
        }
        const from = columns.findIndex(i => i >= (cursors.get(line) ?? 0))
        index = from < 0 ? -1 : unescaped.indexOf(part, from)
      }
      if (index < 0) continue
      for (let i = 0; i < part.length; i++) positions.push(offsets[line] + columns[index + i])
      const end = part.length ? columns[index + part.length - 1] + 1 : index
      cursors.set(line, end)
      positions.push(offsets[line] + end)
      line++
      matched = true
      break
    }
    if (!matched) return null
  }
  return positions
}

/**
 * Returns the link destinations of a Markdown source: inline links and images, autolinks,
 * reference definitions, and static `href`/`src` attributes of HTML.
 * Destinations in code spans, code blocks, frontmatter and HTML comments are excluded.
 */
export function findDestinations(source: string): Destination[] {
  const env: Environment = { definitions: [] }
  const tokens = md.parse(maskFrontmatter(source), env)
  const lines = source.split('\n'), offsets: number[] = []
  let offset = 0
  for (const line of lines) {
    offsets.push(offset)
    offset += line.length + 1
  }
  const result: Destination[] = []
  const report = (destination: Located, positions: number[] | null, fallbackLine: number) => {
    const { start: from, end: to, ...rest } = destination
    const start = positions?.[from], end = positions?.[to]
    if (start === undefined || end === undefined) {
      result.push({ ...rest, line: fallbackLine })
    } else {
      result.push({ ...rest, line: offsets.findLastIndex(n => n <= start) + 1, start, end })
    }
  }
  for (const definition of env.definitions) {
    report(definition, sourceMap(definition.content, definition.bounds, lines, offsets, new Map()), definition.bounds[0] + 1)
  }
  let bounds: [number, number] = [0, lines.length]
  const cursors = new Map<number, number>()
  for (const token of tokens) {
    if (token.map) bounds = token.map
    if (token.type === 'html_block') {
      const positions = sourceMap(token.content.replace(/\n$/, ''), bounds, lines, offsets, cursors)
      for (const destination of htmlDestinations(token.content)) report(destination, positions, bounds[0] + 1)
    }
    if (token.type !== 'inline' || !token.children) continue
    const positions = sourceMap(token.content, bounds, lines, offsets, cursors)
    let rawTag: string | undefined
    for (const child of token.children) {
      // Skip inline HTML code: <code>...</code> and similar raw-text elements.
      if (rawTag) {
        if (child.type === 'html_inline' && child.content.toLowerCase() === `</${rawTag}>`) rawTag = undefined
        continue
      }
      const opening = child.type === 'html_inline' && child.content.match(/^<(pre|code|script|style)(?:\s|>)/i)
      if (opening && !child.content.endsWith('/>')) {
        rawTag = opening[1].toLowerCase()
        continue
      }
      if (child.meta?.destination) report(child.meta.destination, positions, bounds[0] + 1)
      if (child.type === 'html_inline' && child.meta?.sourceStart !== undefined) {
        const base = child.meta.sourceStart as number
        for (const destination of htmlDestinations(child.content)) {
          report({ ...destination, start: destination.start + base, end: destination.end + base }, positions, bounds[0] + 1)
        }
      }
    }
  }
  return result
}

/** Escapes a replacement for HTML attributes. */
export const escapeHtml = (value: string) => md.utils.escapeHtml(value)
