import { escapeHtml, findDestinations } from '../doc-links/destinations.ts'
import { docLink } from '../doc-links/index.ts'
import type { MountTable } from '@cordisjs/docs-cli'
import { entryAnchor } from './anchor.ts'
import type { CatalogEntry } from './catalog.ts'
import { parseDirectives } from './directives.ts'
import { displayName, inlineCode } from './render.ts'

/** The location of the directive that documents an entry. */
export interface Placement {
  /** Page path relative to `srcDir`, in POSIX form. */
  file: string
  /** 1-based line of the directive. */
  line: number
  anchor: string
}

/**
 * Maps entry ids to the directives that document them. Pages are scanned in the order of their
 * paths and directives in source order, so an entry selected by several directives maps to the
 * first one. Directives of unknown entries are skipped; the pages report them when rendered.
 */
export function buildIndex(pages: { file: string; source: string }[], entries: Map<string, unknown>) {
  const index = new Map<string, Placement>()
  const sorted = [...pages].sort((a, b) => a.file < b.file ? -1 : +(a.file > b.file))
  for (const { file, source } of sorted) {
    for (const directive of parseDirectives(source).directives) {
      if (!entries.has(directive.id) || index.has(directive.id)) continue
      index.set(directive.id, { file, line: directive.start + 1, anchor: entryAnchor(directive.id) })
    }
  }
  return index
}

export interface LinkContext {
  entries: Map<string, CatalogEntry>
  index: Map<string, Placement>
  mounts: MountTable
}

export interface LinkError {
  /** 1-based line in the text. */
  line: number
  message: string
}

const SCHEME = /^api:/i

function lookup(href: string, ctx: LinkContext) {
  const id = href.slice(4)
  if (ctx.entries.has(id)) return id
  try {
    const decoded = decodeURIComponent(id)
    if (ctx.entries.has(decoded)) return decoded
  } catch {}
  return id
}

/**
 * Resolves `api:<entry id>` on a page into the link to the directive of the entry:
 * - `#<anchor>` when the directive is on the same page;
 * - `doc:<source-id>/<path>#<anchor>` otherwise, which the `doc:` link transform expands.
 */
export function resolveApiLink(href: string, file: string, ctx: LinkContext): { id: string; link: string } | { error: string } {
  const id = lookup(href, ctx)
  if (!ctx.entries.has(id)) return { error: `unknown API entry "${id}" in "${href}"` }
  const placement = ctx.index.get(id)
  if (!placement) return { error: `API entry "${id}" in "${href}" is not documented by any "::: api" directive` }
  if (placement.file === file) return { id, link: '#' + placement.anchor }
  return { id, link: `${docLink(placement.file, ctx.mounts)}#${placement.anchor}` }
}

/**
 * Replaces the destinations of `api:` links in Markdown text, leaving code and other text
 * untouched. An autolink `<api:id>` becomes a link labeled with the entry's display name.
 *
 * @param file - page path relative to `srcDir`, in POSIX form
 */
export function resolveApiLinks(text: string, file: string, ctx: LinkContext): { text: string; errors: LinkError[] } {
  const edits: { start: number; end: number; text: string }[] = []
  const errors: LinkError[] = []
  for (const destination of findDestinations(text)) {
    const { href, start, end, line } = destination
    if (!SCHEME.test(href)) continue
    const result = resolveApiLink(href, file, ctx)
    if ('error' in result) {
      errors.push({ line, message: result.error })
    } else if (start === undefined || end === undefined) {
      errors.push({ line, message: `cannot locate "${href}" in the source` })
    } else {
      let link = destination.html ? escapeHtml(result.link) : result.link
      if (destination.automatic) {
        const label = inlineCode(displayName(ctx.entries.get(result.id)!.entry))
        link = `[${label}](<${link}>)`
      }
      edits.push({ start, end, text: link })
    }
  }
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    text = text.slice(0, edit.start) + edit.text + text.slice(edit.end)
  }
  return { text, errors }
}
