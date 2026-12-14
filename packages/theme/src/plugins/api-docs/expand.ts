import { SRC_DIR } from '@cordisjs/docs-cli'
import type { SourceTarget } from '../source-transforms/index.ts'
import { parseDirectives } from './directives.ts'
import { renderContext, resolveApiLinks, type buildIndex, type LinkContext } from './links.ts'
import { listedMembers } from './members.ts'
import { LEVELS, renderDirective, renderMissing } from './render.ts'

export interface ApiDocsError {
  /** 1-based line in the page. */
  line: number
  message: string
}

/**
 * Expands the API documentation of a page:
 * - `api:` links of the page, including those in directive bodies, are resolved;
 * - each `::: api <entry id>` directive is replaced by the rendered entry, followed by the
 *   hand-written body of the directive and by the members of the entry that the directive
 *   lists (see {@link buildIndex}); `api:` links of the rendered documentation are resolved.
 *
 * Links are resolved before the directives are expanded, so that reported lines match the page.
 * Invalid content is reported in `errors` and expanded to a fallback:
 * - a link that cannot be resolved points to the anchor of its entry id on the same page;
 * - a directive of an unknown entry is replaced by a heading named after the entry id
 *   (see {@link renderMissing}), followed by its body;
 * - a repeated directive of an entry is replaced by its body.
 *
 * @param file - page path relative to `srcDir`, in POSIX form
 * @param target - the target of the page source (see {@link renderContext})
 */
export function expandApiDocs(source: string, file: string, ctx: LinkContext, target?: SourceTarget): { text: string; errors: ApiDocsError[] } {
  const errors: ApiDocsError[] = []
  const resolved = resolveApiLinks(source, file, ctx)
  errors.push(...resolved.errors)
  const parsed = parseDirectives(resolved.text)
  errors.push(...parsed.errors)

  const lines = resolved.text.split('\n')
  const placed = new Map<string, number>()
  const replacements: { start: number; end: number; text: string }[] = []
  for (const directive of parsed.directives) {
    const line = directive.start + 1
    const item = ctx.entries.get(directive.id)
    const first = placed.get(directive.id)
    const body = directive.body.replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd()
    let content = body
    if (!item) {
      const hint = /\s/.test(directive.id) ? ' (a directive selects exactly one entry)' : ''
      errors.push({ line, message: `unknown API entry "${directive.id}"${hint}` })
      const level = /[#.]/.test(directive.id.slice(directive.id.indexOf(':') + 1)) ? LEVELS.member : LEVELS.section
      content = [renderMissing(directive.id, level, renderContext(ctx)), body].filter(Boolean).join('\n\n')
    } else if (first) {
      errors.push({ line, message: `API entry "${directive.id}" is already documented on line ${first} of this page` })
    } else {
      const members = listedMembers(item.entry, ctx.entries).filter(member => {
        const placement = ctx.index.get(member.id)
        return placement?.owner === directive.id && placement.file === file && placement.line === line
      })
      if (directive.mode === 'code' && item.entry.kind !== 'type') {
        errors.push({ line, message: `"::: api code" shows a type alias, but "${directive.id}" is a ${item.entry.kind}` })
      }
      // The body is resolved with the page, so that its links are not resolved again.
      const result = resolveApiLinks(renderDirective(item.entry, members, directive.mode, body, renderContext(ctx, file, target)), file, ctx)
      for (const error of result.errors) {
        errors.push({ line, message: `in the documentation of "${directive.id}": ${error.message}` })
      }
      content = result.text
    }
    if (!placed.has(directive.id)) placed.set(directive.id, line)
    // Blank lines separate the expansion from adjacent content.
    const before = directive.start > 0 && lines[directive.start - 1].trim() ? [''] : []
    const after = directive.end + 1 < lines.length && lines[directive.end + 1].trim() ? [''] : []
    replacements.push({ start: directive.start, end: directive.end, text: [...before, content, ...after].join('\n') })
  }

  for (const { start, end, text } of replacements.reverse()) {
    lines.splice(start, end - start + 1, text)
  }
  errors.sort((a, b) => a.line - b.line)
  return { text: lines.join('\n'), errors }
}

/** Formats the errors of a page with their locations, one per line. */
export function formatErrors(file: string, errors: ApiDocsError[]) {
  return errors.map(({ line, message }) => `${SRC_DIR}/${file}:${line}: ${message}`).join('\n')
}
