import { escapeHtml, findDestinations } from '../doc-links/destinations.ts'
import { docLink } from '../doc-links/index.ts'
import type { SourceTarget } from '../source-transforms/index.ts'
import type { DocsEntry, MountTable } from '@cordisjs/docs-cli'
import { entryAnchor } from './anchor.ts'
import type { CatalogEntry } from './catalog.ts'
import { parseDirectives } from './directives.ts'
import { isDeclaration, listedMembers, memberGroup, ownerId } from './members.ts'
import { internalizeLinks } from './public.ts'
import { displayName, groupAnchor, groupExpansions, inlineCode, signatureGroups, type RenderContext, type renderEnumMembers } from './render.ts'

/** The location of the directive that documents an entry. */
export interface Placement {
  /** Page path relative to `srcDir`, in POSIX form. */
  file: string
  /** 1-based line of the directive. */
  line: number
  /**
   * The anchor of the entry on the page; empty for the declaration of a flat directive, which
   * is the subject of the page and is linked by the page itself.
   */
  anchor: string
  /** The id of the declaration whose directive lists the entry as a member, if any. */
  owner?: string
  /** The id of the entry under which an interface expanded as a `section` is rendered, if any. */
  expandedBy?: string
}

/**
 * Maps entry ids to the directives that document them:
 * - an entry selected by a directive maps to that directive; pages are scanned in the order of
 *   their paths and directives in source order, so an entry selected by several directives
 *   maps to the first one;
 * - a member of a declaration (see {@link listedMembers}) that no directive selects maps to the
 *   directive of the declaration, which lists it;
 * - a type that no directive selects maps to the first entry above that expands it (see
 *   {@link groupExpansions}): an interface expanded as a `section` with its own anchor, which
 *   the entry renders, together with its fields; another type with the anchor of that entry.
 *
 * Directives of unknown entries are skipped; the pages report them when rendered.
 */
export function buildIndex(pages: { file: string; source: string }[], entries: Map<string, CatalogEntry>) {
  const index = new Map<string, Placement>()
  const sorted = [...pages].sort((a, b) => a.file < b.file ? -1 : +(a.file > b.file))
  for (const { file, source } of sorted) {
    for (const directive of parseDirectives(source).directives) {
      const item = entries.get(directive.id)
      if (!item || index.has(directive.id)) continue
      const flat = directive.mode === 'flat' && isDeclaration(item.entry)
      index.set(directive.id, { file, line: directive.start + 1, anchor: flat ? '' : entryAnchor(directive.id) })
    }
  }
  for (const [id, placement] of [...index]) {
    const owner = entries.get(id)!.entry
    if (!isDeclaration(owner)) continue
    for (const member of listedMembers(owner, entries)) {
      if (index.has(member.id)) continue
      index.set(member.id, { file: placement.file, line: placement.line, anchor: entryAnchor(member.id), owner: id })
    }
  }
  const lookup = (id: string) => entries.get(id)?.entry
  // In the order of the pages: each directive followed by the members that it lists.
  const ordered = [...index].filter(([, placement]) => !placement.owner).flatMap(([id, placement]) => [
    [id, placement] as const,
    ...[...index].filter(([, member]) => member.owner === id),
  ])
  for (const [id, placement] of ordered) {
    const entry = entries.get(id)!.entry
    const { file, line } = placement
    for (const { id: type, mode } of signatureGroups(entry).flatMap(group => groupExpansions(entry, group, lookup))) {
      if (index.has(type)) continue
      if (mode !== 'section' || !entries.has(type)) {
        index.set(type, { file, line, anchor: placement.anchor })
        continue
      }
      index.set(type, { file, line, anchor: entryAnchor(type), expandedBy: id })
      for (const field of sectionFields(entries.get(type)!.entry, entries)) {
        if (!index.has(field.id)) index.set(field.id, { file, line, anchor: entryAnchor(field.id), owner: type })
      }
    }
  }
  return index
}

/** The fields of an interface expanded as a list or a section: the instance properties and methods that its directive lists. */
function sectionFields(owner: DocsEntry, entries: Map<string, CatalogEntry>) {
  return listedMembers(owner, entries).filter(member => ['property', 'method'].includes(memberGroup(member)))
}

export interface LinkContext {
  entries: Map<string, CatalogEntry>
  index: Map<string, Placement>
  mounts: MountTable
  /** The URL at which the site is published, without a trailing slash, whose links in references are internalized. */
  publicUrl?: string
  /** The title of the page at a site path, or of its heading with a hash (without `#`), if any. */
  pageTitle?: (path: string, hash?: string) => string | undefined
}

export interface LinkError {
  /** 1-based line in the text. */
  line: number
  message: string
}

const SCHEME = /^api:/i

/**
 * The enum entry that has a member with the id, such as `cordis:FiberState` for
 * `cordis:FiberState.ACTIVE`, if any.
 */
export function enumOf(id: string, entries: Map<string, CatalogEntry>) {
  const owner = ownerId(id)
  const item = owner === undefined ? undefined : entries.get(owner)
  if (item?.entry.kind !== 'enum') return
  const name = id.slice(owner!.length + 1)
  return item.entry.members?.some(member => member.name === name) ? item.entry : undefined
}

/** Whether an entry or enum member is placed in the documentation, so that `api:` links to it resolve. */
export function isPlaced(id: string, ctx: LinkContext) {
  if (ctx.entries.has(id)) return ctx.index.has(id)
  const owner = enumOf(id, ctx.entries)
  return !!owner && ctx.index.has(owner.id)
}

/**
 * The context of rendering the entries of the catalogs (see {@link RenderContext}).
 *
 * @param file - the page of the rendered text, relative to `srcDir` in POSIX form, to which
 *   links to the headings of signature groups are resolved
 * @param target - the target of the rendered text; only headings of the `html` target link to
 *   the sources of their entries
 */
export function renderContext(ctx: LinkContext, file?: string, target?: SourceTarget): RenderContext {
  return {
    source: target === 'html' ? id => ctx.entries.get(id)?.url : undefined,
    entry: id => ctx.entries.get(id)?.entry,
    fields: (id) => {
      const owner = ctx.entries.get(id)?.entry
      if (owner?.kind !== 'interface') return
      const fields = sectionFields(owner, ctx.entries)
      return fields.length ? fields : undefined
    },
    sectionPlaced: (id, owner) => ctx.index.get(id)?.expandedBy === owner,
    linkable: id => isPlaced(id, ctx),
    instance: id => ctx.entries.get(id)?.entry.doc?.instance,
    mixin: (id) => {
      const mixin = mixinsOf(ctx.entries).get(id)?.find(mixin => ctx.index.has(mixin))
      return mixin === undefined ? undefined : ctx.entries.get(mixin)!.entry
    },
    internalize: ctx.publicUrl === undefined ? undefined : text => internalizeLinks(text, ctx.publicUrl!, ctx.pageTitle),
    link: (id, index) => {
      if (file === undefined) return
      const result = resolveApiLink(`api:${id}`, file, ctx)
      if ('error' in result) return
      return index ? result.link.replace(/#.*$/, '') + '#' + groupAnchor(id, index) : result.link
    },
  }
}

const mixinCache = new WeakMap<Map<string, CatalogEntry>, Map<string, string[]>>()

/**
 * Maps entry ids to the ids of their mixins: the members declared in module augmentations
 * (`augmented`) that are expanded from them (`origin`), such as `cordis:Context#timeout` for
 * `@cordisjs/timer:TimerService#timeout`.
 */
function mixinsOf(entries: Map<string, CatalogEntry>) {
  let mixins = mixinCache.get(entries)
  if (!mixins) {
    mixins = new Map()
    for (const { entry } of entries.values()) {
      if (!entry.augmented || !entry.origin) continue
      mixins.set(entry.origin, [...mixins.get(entry.origin) ?? [], entry.id])
    }
    mixinCache.set(entries, mixins)
  }
  return mixins
}

function lookup(href: string, ctx: LinkContext) {
  const id = href.slice(4)
  const known = (id: string) => ctx.entries.has(id) || !!enumOf(id, ctx.entries)
  if (known(id)) return id
  try {
    const decoded = decodeURIComponent(id)
    if (known(decoded)) return decoded
  } catch {}
  return id
}

/**
 * Resolves `api:<entry id>` on a page into the link to the directive of the entry:
 * - `#<anchor>` when the directive is on the same page;
 * - `doc:<source-id>/<path>#<anchor>` otherwise, which the `doc:` link transform expands.
 *
 * The link to the declaration of a flat directive has no anchor (`#` on the same page). A member
 * of an enum, such as `cordis:FiberState.ACTIVE`, is linked to its item in the members of the
 * enum (see {@link renderEnumMembers}).
 */
export function resolveApiLink(href: string, file: string, ctx: LinkContext): { id: string; link: string } | { error: string } {
  const id = lookup(href, ctx)
  const owner = ctx.entries.has(id) ? undefined : enumOf(id, ctx.entries)
  if (!ctx.entries.has(id) && !owner) return { error: `unknown API entry "${id}" in "${href}"` }
  const placement = ctx.index.get(owner?.id ?? id)
  if (!placement) return { error: `API entry "${owner?.id ?? id}" in "${href}" is not documented by any "::: api" directive` }
  const anchor = owner ? entryAnchor(id) : placement.anchor
  const fragment = anchor ? '#' + anchor : ''
  if (placement.file === file) return { id, link: fragment || '#' }
  return { id, link: docLink(placement.file, ctx.mounts) + fragment }
}

/**
 * Replaces the destinations of `api:` links in Markdown text, leaving code and other text
 * untouched. An autolink `<api:id>` becomes a link labeled as inline code with:
 * - the display name of an entry (see {@link displayName}), such as `fiber.state` and `fiber.effect()`;
 * - the name of an enum member, such as `FAILED` for `cordis:FiberState.FAILED`.
 *
 * A link that cannot be resolved is reported and points to `#<anchor>` of its entry id on
 * the same page, labeled with the entry id for an autolink, so that the text is still rendered.
 *
 * @param file - page path relative to `srcDir`, in POSIX form
 */
export function resolveApiLinks(text: string, file: string, ctx: LinkContext): { text: string; errors: LinkError[] } {
  const edits: { start: number; end: number; text: string }[] = []
  const errors: LinkError[] = []
  for (const destination of findDestinations(text)) {
    const { href, start, end, line } = destination
    if (!SCHEME.test(href)) continue
    let result = resolveApiLink(href, file, ctx)
    if ('error' in result) {
      errors.push({ line, message: result.error })
      const id = lookup(href, ctx)
      result = { id, link: '#' + entryAnchor(id) }
    }
    if (start === undefined || end === undefined) {
      errors.push({ line, message: `cannot locate "${href}" in the source` })
      continue
    }
    let link = destination.html ? escapeHtml(result.link) : result.link
    if (destination.automatic) {
      const item = ctx.entries.get(result.id)
      const owner = !item && enumOf(result.id, ctx.entries)
      const label = inlineCode(item ? displayName(item.entry, renderContext(ctx)) : owner ? result.id.slice(owner.id.length + 1) : result.id)
      link = `[${label}](<${link}>)`
    }
    edits.push({ start, end, text: link })
  }
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    text = text.slice(0, edit.start) + edit.text + text.slice(edit.end)
  }
  return { text, errors }
}
