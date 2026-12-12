import { SRC_DIR } from '@cordisjs/docs-cli'
import { parseDirectives } from './directives.ts'
import { resolveApiLinks, type buildIndex, type LinkContext } from './links.ts'
import { listedMembers } from './members.ts'
import { renderDirective } from './render.ts'

/**
 * Expands the API documentation of a page:
 * - `api:` links of the page, including those in directive bodies, are resolved;
 * - each `::: api <entry id>` directive is replaced by the rendered entry, followed by the
 *   hand-written body of the directive and by the members of the entry that the directive
 *   lists (see {@link buildIndex}); `api:` links of the rendered documentation are resolved.
 *
 * Links are resolved before the directives are expanded, so that reported lines match the page.
 *
 * @param file - page path relative to `srcDir`, in POSIX form
 * @throws an error listing every invalid directive and link with its location
 */
export function expandApiDocs(source: string, file: string, ctx: LinkContext): string {
  const errors: { line: number; message: string }[] = []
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
    if (!item) {
      const hint = /\s/.test(directive.id) ? ' (a directive selects exactly one entry)' : ''
      errors.push({ line, message: `unknown API entry "${directive.id}"${hint}` })
      continue
    }
    const first = placed.get(directive.id)
    if (first) {
      errors.push({ line, message: `API entry "${directive.id}" is already documented on line ${first} of this page` })
      continue
    }
    placed.set(directive.id, line)
    const body = directive.body.replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd()
    const members = listedMembers(item.entry, ctx.entries).filter(member => {
      const placement = ctx.index.get(member.id)
      return placement?.owner === directive.id && placement.file === file && placement.line === line
    })
    // The body is resolved with the page, so that its links are not resolved again.
    const generated = resolveApiLinks(renderDirective(item.entry, members, directive.flat, body), file, ctx)
    for (const error of generated.errors) {
      errors.push({ line, message: `in the documentation of "${directive.id}": ${error.message}` })
    }
    // Blank lines separate the expansion from adjacent content.
    const before = directive.start > 0 && lines[directive.start - 1].trim() ? [''] : []
    const after = directive.end + 1 < lines.length && lines[directive.end + 1].trim() ? [''] : []
    replacements.push({ start: directive.start, end: directive.end, text: [...before, generated.text, ...after].join('\n') })
  }

  if (errors.length) {
    throw new Error(errors
      .sort((a, b) => a.line - b.line)
      .map(({ line, message }) => `${SRC_DIR}/${file}:${line}: ${message}`)
      .join('\n'))
  }
  for (const { start, end, text } of replacements.reverse()) {
    lines.splice(start, end - start + 1, text)
  }
  return lines.join('\n')
}
