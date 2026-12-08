import { SRC_DIR } from '@cordisjs/docs-cli'
import { Stage, type SourceTransform } from '../source-transforms/index.ts'

/** Frontmatter block, which tag processing leaves untouched. */
export const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---[^\S\n]*(?:\r?\n|$)/

/** Opening or closing line of a fenced code block (CommonMark: at most 3 spaces of indentation). */
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/

/** Indentation and block quote markers before the content of a line. */
const PREFIX_RE = /^(\s*(?:>\s*)*)([\s\S]*)$/

const TAG_RE = /<\/?llm-(?:only|exclude)>/

export interface TagOptions {
  /** Tag whose marker lines are removed and whose content is kept. */
  unwrap: string
  /** Tag whose marker lines are removed together with its content. */
  drop: string
}

function isFenceEnd(trimmed: string, fence: string) {
  return trimmed.startsWith(fence) && trimmed === fence[0].repeat(trimmed.length)
}

/** Processes tag pairs within a line; code spans (odd parts of the split) are kept. */
function processInline(line: string, { unwrap, drop }: TagOptions) {
  const pair = (tag: string) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g')
  return line
    .split(/(`+[^`]*`+)/)
    .map((part, index) => index % 2 ? part : part.replace(pair(drop), '').replace(pair(unwrap), '$1'))
    .join('')
}

/** The block quote markers of a line, which keep a removed line inside its block quote. */
function quotePrefix(line: string) {
  return line.match(/^\s*((?:>\s*)*)/)![1].trimEnd()
}

/**
 * Processes `<llm-only>` and `<llm-exclude>` in a Markdown body, line by line:
 * - a line consisting of a marker, optionally after block quote markers, opens or closes a block;
 * - a pair of markers within a line is processed inline, except in code spans;
 * - markers in fenced code blocks are kept.
 *
 * Removed lines are replaced by their block quote markers (or empty lines), so that the line
 * numbers of the remaining content are preserved. A body without markers is returned unchanged.
 */
export function processTags(body: string, options: TagOptions): string {
  if (!TAG_RE.test(body)) return body
  const { unwrap, drop } = options
  const out: string[] = []
  let fence: string | undefined
  let dropping = false
  for (const text of body.split('\n')) {
    const trimmed = text.trim()
    const marker = text.match(PREFIX_RE)![2].trim()
    if (dropping) {
      // Fences inside a dropped block are dropped with it.
      if (marker === `</${drop}>`) dropping = false
      out.push(quotePrefix(text))
      continue
    }
    if (fence) {
      out.push(text)
      if (isFenceEnd(trimmed, fence)) fence = undefined
      continue
    }
    const open = trimmed.match(FENCE_RE)
    if (open) {
      fence = open[1]
      out.push(text)
      continue
    }
    if (marker === `<${drop}>`) dropping = true
    if (marker === `<${drop}>` || marker === `<${unwrap}>` || marker === `</${unwrap}>`) {
      out.push(quotePrefix(text))
      continue
    }
    out.push(processInline(text, options))
  }
  if (dropping) throw new Error(`<${drop}> is not closed`)
  return out.join('\n')
}

/**
 * Collapses each run of blank lines outside fenced code blocks into one line, and removes blank
 * lines at both ends. Lines of block quote markers count as blank; a run containing an empty line
 * becomes an empty line, otherwise its first line is kept.
 */
export function collapseBlankLines(markdown: string) {
  const out: string[] = []
  let run: string[] = []
  let fence: string | undefined
  const flush = () => {
    if (run.length) out.push(run.find(line => !line.trim()) ?? run[0])
    run = []
  }
  for (const line of markdown.split('\n')) {
    const trimmed = line.trim()
    if (fence) {
      out.push(line)
      if (isFenceEnd(trimmed, fence)) fence = undefined
      continue
    }
    if (/^[>\s]*$/.test(line)) {
      run.push(line.trim() ? line : '')
      continue
    }
    flush()
    const open = trimmed.match(FENCE_RE)
    if (open) fence = open[1]
    out.push(line)
  }
  const blank = (line?: string) => line !== undefined && /^[>\s]*$/.test(line)
  while (blank(out[0])) out.shift()
  return out.join('\n')
}

/** Applies {@link processTags} to the body of a page source, keeping the frontmatter. */
export function processPageTags(source: string, options: TagOptions) {
  const frontmatter = source.match(FRONTMATTER_RE)?.[0] ?? ''
  const body = source.slice(frontmatter.length)
  return frontmatter + processTags(body, options)
}

/**
 * The source transform of the audience tags, in the `Audience` stage, which preserves line numbers:
 * - `html`: drops `<llm-only>` blocks and unwraps `<llm-exclude>`;
 * - `markdown`: unwraps `<llm-only>` and drops `<llm-exclude>` blocks.
 */
export function audienceTags(): SourceTransform {
  return {
    name: 'audience-tags',
    stage: Stage.Audience,
    transform(source, { file, target }) {
      const options = target === 'html'
        ? { unwrap: 'llm-exclude', drop: 'llm-only' }
        : { unwrap: 'llm-only', drop: 'llm-exclude' }
      try {
        return processPageTags(source, options)
      } catch (error) {
        throw new Error(`${SRC_DIR}/${file}: ${(error as Error).message}`)
      }
    },
  }
}
