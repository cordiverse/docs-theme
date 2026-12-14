// Rendering of API entries as Markdown. All presentation choices are made in this module.

import { escapeHtml } from '../doc-links/destinations.ts'
import { entryAnchor, splitPath } from './anchor.ts'
import type { DirectiveMode } from './directives.ts'
import { atxLevel, fenceTracker, longestRun } from './markdown.ts'
import { isCalled, isDeclaration, isEvent, memberGroup, type listedMembers } from './members.ts'
import type { internalizeLinks } from './public.ts'
import { aliasCode, dropTopArguments, fieldType, parseSignature, primaryShape, type CallShape, type Param, type Shape } from './signature.ts'
import type { ApiDoc, ApiDocExpand, ApiDocParam, ApiOverload, DocsEntry } from '@cordisjs/docs-cli'

/** Labels of the generated sections. */
export const LABELS = {
  deprecated: 'Deprecated',
  parameters: 'Parameters',
  type: 'type',
  returns: 'returns',
  extends: 'extends',
  implements: 'implements',
  members: 'members',
  constructor: 'Constructor',
  staticProperty: 'Static Properties',
  staticMethod: 'Static Methods',
  property: 'Instance Properties',
  method: 'Instance Methods',
  event: 'Events',
  eventPrefix: 'Event',
  dispatch: 'dispatch',
  example: 'Example',
  examples: 'Examples',
}

/** The heading level of an interface expanded as a section (see {@link renderEntry}). */
const SECTION_LEVEL = 3

/** Badges appended to the heading, by stability and deprecation. */
export const BADGES = {
  experimental: '<Badge type="warning" text="experimental" />',
  deprecated: '<Badge type="danger" text="deprecated" />',
}

/** The badges of an entry or an enum member: `experimental`, then `deprecated`, each when it applies. */
function badges(item: { stability: DocsEntry['stability']; deprecated?: boolean }) {
  return [item.stability === 'experimental' && BADGES.experimental, item.deprecated && BADGES.deprecated].filter(Boolean).join(' ')
}

/** Prefixes of the headings of declarations, by kind. */
export const PREFIXES = new Map<DocsEntry['kind'], string>([
  ['class', 'Class'],
  ['interface', 'Interface'],
  ['enum', 'Enum'],
  ['namespace', 'Namespace'],
  ['type', 'Type'],
])

/**
 * Heading levels of entries, independent of the headings of the page; headings in the
 * documentation of an entry are placed below it.
 * - `section`: declarations and top-level entries, and the groups of the members of a flat
 *   directive;
 * - `member`: other members, including those listed by the directive of their declaration.
 */
export const LEVELS = { section: 2, member: 3 }

/** Language of examples written without a code fence. */
export const CODE_LANG = 'ts'

/** The catalog data that rendering depends on beyond the rendered entry. */
export interface RenderContext {
  /**
   * Whether an entry is placed in the documentation, so that the names of types that refer to
   * it are links (see {@link typeFormatter}).
   */
  linkable?: (id: string) => boolean
  /** The name of the instances of the class or interface with the id, declared by `@instance`, if any. */
  instance?: (id: string) => string | undefined
  /**
   * A placed mixin of the entry with the id, if any: a member declared in a module augmentation
   * that is expanded from the entry, such as `cordis:Context#timeout` for
   * `@cordisjs/timer:TimerService#timeout` (see {@link renderEntry}).
   */
  mixin?: (id: string) => DocsEntry | undefined
  /**
   * The resolved link to the heading of a signature group of a placed entry (see
   * {@link groupAnchor}), if the entry is placed. Without it, a link to a group is an `api:`
   * link to the entry.
   */
  link?: (id: string, index: number) => string | undefined
  /**
   * Rewrites the links of a reference (`@see`) to pages of the site at its public URL into
   * internal links (see {@link internalizeLinks}).
   */
  internalize?: (text: string) => string
  /** The URL of the source of the entry with the id, which its headings link to, if any. */
  source?: (id: string) => string | undefined
  /** The entry with the id, if any. */
  entry?: (id: string) => DocsEntry | undefined
  /**
   * The fields of the interface with the id, which an expansion of the interface lists (see
   * {@link groupExpansions}), if the interface has any.
   */
  fields?: (id: string) => DocsEntry[] | undefined
  /**
   * Whether the section of an interface expanded as a `section` is placed under the entry with
   * the id `owner`, which renders it; elsewhere, the interface is linked (see {@link renderEntry}).
   */
  sectionPlaced?: (id: string, owner: string) => boolean
}

/** The names in type text, such as `Fiber.Options` and `T`. */
function typeNames(text: string) {
  return text.match(/[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/g) ?? []
}

/**
 * The expansions of a signature group of an entry:
 * - the types of its `@expandType` tags (`doc.expands`);
 * - the types with their own `@expand` tags (`doc.expand` of the type) that its signatures refer
 *   to, except for those that the entry prevents (`doc.preventExpands`) and those in the mode
 *   `list` that no parameter refers to.
 *
 * An expansion without a mode, from a catalog of an earlier version, is shown as `code`.
 */
export function groupExpansions(entry: DocsEntry, group: SignatureGroup | undefined, lookup: (id: string) => DocsEntry | undefined = () => undefined): ApiDocExpand[] {
  const result = (group?.doc?.expands ?? []).map(item => ({ ...item, mode: item.mode ?? 'code' }))
  if (!group) return result
  const references = entry.references ?? {}
  const prevented = new Set(entry.doc?.preventExpands)
  const refers = (text: string, id: string) => typeNames(text).some(name => references[name] === id)
  const params = group.signatures.flatMap((signature) => {
    const shape = parseSignature(entry, signature)
    return shape?.kind === 'call' ? shape.params.map(param => param.type ?? '') : []
  })
  for (const name of group.signatures.flatMap(typeNames)) {
    const id = Object.hasOwn(references, name) ? references[name] : undefined
    if (!id || id === entry.id || prevented.has(id) || result.some(item => item.id === id)) continue
    const expand = lookup(id)?.doc?.expand
    if (!expand || (expand.mode === 'list' && !params.some(type => refers(type, id)))) continue
    result.push({ ...expand, mode: expand.mode ?? 'code' })
  }
  return result
}

/** A field of an expanded parameter type, listed below the parameter (see {@link renderParams}). */
interface Field {
  name: string
  /** The formatted type of the field. */
  code?: string
  /** The summary of the field, as written. */
  text?: string
  /** The badges of the field. */
  badge?: string
}

/**
 * The name of an instance of a class or interface:
 * - the name declared by `@instance`, such as `ctx` for `Context`;
 * - otherwise the name of the declaration in camel case, such as `fiber` for `Fiber`.
 */
export function instanceName(id: string, ctx: RenderContext = {}) {
  const declared = ctx.instance?.(id)
  if (declared) return declared
  const parts = splitPath(id.slice(id.indexOf(':') + 1))
  const owner = parts[parts.length - 1].name
  // A leading acronym is lowercased as a whole, such as `HTTPServer` → `httpServer`.
  const acronym = owner.match(/^[A-Z]+(?=[A-Z][a-z]|$)/)?.[0]
  const head = acronym && acronym.length > 1 ? acronym : owner[0]
  return head.toLowerCase() + owner.slice(head.length)
}

/** Formats a member name after its owner: `.name`, or `[name]` for literal and computed names. */
function member(name: string) {
  if (name.startsWith('[')) return name
  if (/^["']/.test(name)) return `[${name}]`
  return '.' + name
}

/**
 * The name of an entry id without parameters:
 * - instance members follow the instance name of their owner (see {@link instanceName}), such
 *   as `fiber.ctx`, `ctx.use` and `ctx["std:cli"]`; a call signature is the instance name
 *   itself, such as `http`;
 * - static members follow the owner path, such as `Service.init` and `FsError[Symbol.hasInstance]`;
 * - constructors and construct signatures are `new <owner path>`, such as `new Cli`.
 *
 * @param rename - the name that replaces the last segment of the path (`@rename`), such as
 *   `std.timer` for `Context#"std:timer"`, shown as `ctx.std.timer`
 */
function pathName(id: string, ctx: RenderContext, constructor = false, rename?: string) {
  const path = id.slice(id.indexOf(':') + 1)
  const parts = splitPath(path)
  const last = parts[parts.length - 1]
  const owner = path.slice(0, path.length - last.sep.length - last.name.length)
  if (constructor || (last.sep === '#' && last.name === 'new()')) return `new ${owner}`
  const name = rename ? '.' + rename : member(last.name)
  if (last.sep === '#') {
    const base = instanceName(id.slice(0, id.length - last.sep.length - last.name.length), ctx)
    return last.name === '()' ? base : base + name
  }
  if (last.sep === '.') return owner + name
  return rename ?? last.name
}

/**
 * The name of an entry without parameters (see {@link pathName}), and whether the entry is
 * called (see {@link isCalled}). An event is named by its name in double quotes, without its
 * owner, such as `"update"` and `"internal/fiber"`, as listeners subscribe to it by the name.
 * Its heading names it as an event, such as `Event: "update"` (see {@link renderHeading}).
 */
function entryName(entry: DocsEntry, ctx: RenderContext) {
  const name = isEvent(entry)
    ? `"${splitPath(entry.path).at(-1)!.name.replace(/^(["'])(.*)\1$/, '$2')}"`
    : pathName(entry.id, ctx, entry.kind === 'constructor', entry.doc?.rename)
  return { name, called: name.startsWith('new ') || isCalled(entry) }
}

/** Formats the parameters of a call in a heading, such as `setup, label?` or `...args`. */
function paramList(params: Param[]) {
  return params.map(param => `${param.rest ? '...' : ''}${param.name}${param.optional ? '?' : ''}`).join(', ')
}

/**
 * The name of an entry in the outline and in autolinks:
 * - called entries: the name followed by `()`, such as `ctx.use()` and `new Cli()`;
 * - others: the name, such as `fiber.ctx` and `Service.init`.
 */
export function displayName(entry: DocsEntry, ctx: RenderContext = {}) {
  const { name, called } = entryName(entry, ctx)
  return called ? name + '()' : name
}

/** The name of a call with its parameters, such as `ctx.effect(execute, label?)`. */
function callName(entry: DocsEntry, shape: CallShape, ctx: RenderContext) {
  return `${entryName(entry, ctx).name}(${paramList(shape.params)})`
}

/** An `api:` link to an entry labeled with its name (see {@link displayName}). */
function autolink(id: string) {
  return /^[^\s<>]+$/.test(id) ? `<api:${id}>` : `[${inlineCode(id)}](<api:${id}>)`
}

/** Formats text as an inline code span. */
export function inlineCode(text: string) {
  const ticks = '`'.repeat(longestRun(text, '`') + 1)
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return `${ticks}${pad}${text}${pad}${ticks}`
}

/** Formats code as a fenced code block. */
export function codeBlock(code: string, lang = CODE_LANG) {
  const fence = '`'.repeat(Math.max(3, longestRun(code, '`') + 1))
  return `${fence}${lang}\n${code}\n${fence}`
}

/** Escapes the characters of plain text that Markdown or Vue templates would interpret. */
function escapeText(text: string) {
  return text.replace(/[\\`*_[\]<>&|~{}]/g, '\\$&')
}

/** A signature group of an entry with a heading of its own (see {@link renderEntry}). */
export interface GroupHeading {
  /** The first signature of the group. */
  signature: string
  /** The index of the group among the signature groups of the entry. */
  index: number
}

/**
 * The anchor of the heading of a signature group (see {@link renderEntry}): the anchor of the
 * entry for the first group, which `api:` links point to, and `<anchor>-<index>` for the
 * others, such as `cordis-context-timeout-1`.
 */
export function groupAnchor(id: string, index: number) {
  return entryAnchor(id) + (index ? `-${index}` : '')
}

/** The anchors of the headings of an entry (see {@link groupAnchor}). */
export function headingAnchors(entry: DocsEntry) {
  const groups = signatureGroups(entry)
  return groups.length > 1 ? groups.map((_, index) => groupAnchor(entry.id, index)) : [entryAnchor(entry.id)]
}

/**
 * The heading line of an entry, with its badge and explicit anchor.
 * - The heading of a declaration starts with the prefix of its kind, such as `Class: Fiber`,
 *   which the outline omits.
 * - The heading of a called entry shows the parameters of its first signature that is not
 *   hidden, which the outline omits, such as `ctx.effect(execute, label?)` shown as
 *   `ctx.effect()` in the outline.
 * - The heading of a signature group (`group`) shows the parameters of its first signature and
 *   has the anchor of the group (see {@link groupAnchor}). The outline shows only the heading
 *   of the first group: the others have the class `ignore-header`, which the outline omits.
 * - The heading of an event starts with `Event`, such as `Event: "update"`, which the outline
 *   keeps; the parameters of its listeners are listed below it.
 * - The `deprecated` badge follows `deprecated`, which is that of the entry by default and that
 *   of the signature group whose signatures the heading shows (see {@link signatureGroups}).
 * - The heading of an entry with a source URL (see {@link RenderContext.source}) ends with a
 *   link to the source, which opens in a new tab and which the outline omits.
 */
export function renderHeading(entry: DocsEntry, level: number, ctx: RenderContext = {}, group?: GroupHeading, deprecated = !!entry.deprecated) {
  const badge = badges({ stability: entry.stability, deprecated })
  const { name, called } = entryName(entry, ctx)
  // The outline shows the prefix of events, which distinguishes them from properties, and omits
  // the prefix of declarations, which keeps their names aligned with those of members.
  const prefix = isEvent(entry)
    ? `${LABELS.eventPrefix}: `
    : PREFIXES.has(entry.kind) ? `<span class="ignore-header">${PREFIXES.get(entry.kind)}: </span>` : ''
  let title = prefix + escapeText(name)
  if (called) {
    const shape = group ? parseSignature(entry, group.signature) : primaryShape(entry)
    const params = shape?.kind === 'call' ? paramList(shape.params) : ''
    // The outline omits elements of the class `ignore-header` among the children of a heading.
    title += params ? `(<span class="ignore-header">${escapeText(params)}</span>)` : '()'
  }
  const attrs = group ? `#${groupAnchor(entry.id, group.index)}${group.index ? ' .ignore-header' : ''}` : `#${entryAnchor(entry.id)}`
  const url = ctx.source?.(entry.id)
  const source = url ? ` <a class="api-source ignore-header" href="${escapeHtml(url)}" target="_blank" rel="noreferrer" title="View source" aria-label="View source"></a>` : ''
  return `${'#'.repeat(level)} ${title}${badge ? ' ' + badge : ''}${source} {${attrs}}`
}

/**
 * The heading of an entry absent from the catalogs, named after its path, such as
 * `fiber.settled` for `cordis:Fiber#settled`, with the anchor that the entry would have.
 */
export function renderMissing(id: string, level: number, ctx: RenderContext = {}) {
  return `${'#'.repeat(level)} ${escapeText(pathName(id, ctx))} {#${entryAnchor(id)}}`
}

/**
 * Shifts the ATX headings of documentation text so that the highest one has level `min`,
 * keeping their relative levels and clamping them to 6. Headings in code blocks are kept.
 */
export function shiftHeadings(text: string, min: number) {
  const lines = text.split('\n')
  const fences = fenceTracker()
  const headings = lines.map(line => fences.next(line) ? 0 : atxLevel(line))
  const top = Math.min(...headings.filter(Boolean))
  if (!Number.isFinite(top) || top >= min) return text
  return lines.map((line, index) => {
    if (!headings[index]) return line
    const level = Math.min(6, headings[index] + min - top)
    return line.replace(/^ {0,3}#+/, '#'.repeat(level))
  }).join('\n')
}

/** Indents the continuation lines of a list item. */
function listItem(text: string) {
  return '- ' + text.split('\n').map((line, index) => index && line ? '  ' + line : line).join('\n')
}

function capitalize(name: string) {
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** A container with a fence longer than any colon run in its content. */
function container(type: string, title: string, content: string) {
  const fence = ':'.repeat(Math.max(3, longestRun(content, ':') + 1))
  return `${fence} ${type}${title ? ' ' + title : ''}\n${content}\n${fence}`
}

/** A reference that consists of one link to a site path, such as `[Effects](</guide/effects>)`. */
const SITE_LINK = /^\[(?:[^\]\\]|\\.)*\]\(<?(\/[^\s<>()]*)>?\)$/

/**
 * Renders references as a `see` container: one reference as a paragraph, or several as a list.
 * A reference that consists of one link to a page of the site is rendered as the breadcrumb of
 * the page (see `breadcrumbs`); other references are kept.
 */
function seeAlso(items: string[]) {
  items = items.map(item => {
    const match = item.trim().match(SITE_LINK)
    return match ? `<Breadcrumb href="${escapeHtml(match[1])}" />` : item
  })
  return container('see', '', items.length === 1 ? items[0] : items.map(listItem).join('\n'))
}

/**
 * Renders documentation as Markdown blocks, in this order: deprecation warning, summary,
 * remarks, parameters, return value, examples, `@see` references, other tags. The dispatch
 * method of an event follows the types of its signatures (see {@link renderGroup}).
 *
 * @param level - heading level of the entry; headings in the text are placed below it
 * @param typed - whether the parameters and the return value are rendered with the types of
 *   the signatures (see {@link renderShape}) and are therefore omitted
 * @param details - blocks placed after the remarks, such as the members of an enum
 */
export function renderDoc(doc: ApiDoc, level: number, typed = false, details: string[] = [], ctx: RenderContext = {}): string[] {
  const text = docText(level)
  const blocks: string[] = []
  if (doc.deprecated) blocks.push(container('danger', LABELS.deprecated, text(doc.deprecated)))
  if (doc.summary) blocks.push(text(doc.summary))
  if (doc.remarks) blocks.push(text(doc.remarks))
  blocks.push(...details)
  if (doc.params?.length && !typed) {
    blocks.push(`**${LABELS.parameters}**`)
    blocks.push(doc.params.map(param => listItem(`${inlineCode(param.name)} — ${text(param.text)}`)).join('\n'))
  }
  if (doc.returns && !typed) blocks.push(`**${capitalize(LABELS.returns)}:** ${text(doc.returns)}`)
  if (doc.examples?.length) {
    blocks.push(`**${doc.examples.length > 1 ? LABELS.examples : LABELS.example}**`)
    for (const example of doc.examples) {
      const trimmed = example.trim()
      blocks.push(/^\s*(`{3,}|~{3,})/m.test(trimmed) ? text(trimmed) : codeBlock(trimmed))
    }
  }
  if (doc.see?.length) {
    blocks.push(seeAlso(doc.see.map(item => text(ctx.internalize?.(item) ?? item))))
  }
  for (const tag of doc.tags ?? []) {
    const name = capitalize(tag.name)
    blocks.push(tag.text.trim() ? `**${name}:** ${text(tag.text)}` : `**${name}**`)
  }
  return blocks
}

/** Formats documentation text placed below a heading of the given level. */
function docText(level: number) {
  return (value: string) => shiftHeadings(value.trim(), Math.min(6, level + 1))
}

/** A list item of a labeled value: `label: \`type\` text`, omitting the absent parts. */
function typeItem(label: string, code: string | undefined, text: string | undefined) {
  return listItem([label, code, text].filter(Boolean).join(' '))
}

/** Formats a type of an entry as inline code (see {@link typeFormatter}). */
export type TypeFormatter = (type: string) => string

/** Whether a name in a type is a member name or a parameter name, which is followed by `:` or `?:`. */
function isMemberName(type: string, start: number, end: number) {
  const before = type.slice(0, start).trimEnd()
  return /^\??\s*:/.test(type.slice(end).trimStart()) && (!before || /[{;,(]$|(?:^|[^\w$])(?:readonly|\.\.\.)$/.test(before))
}

/**
 * The formatter of the types of an entry. A type is inline code; when it names entries that
 * the documentation places (`linkable`), it becomes `<span class="api-type" v-pre>`, styled as
 * inline code, in which these names are links, such as `Fiber<Instance<P>>` with links on
 * `Fiber` and `Instance`. The names of entries are:
 * - the names that the catalog maps to entries in {@link DocsEntry.references}, outside string
 *   literals and except member and parameter names;
 * - of a dotted name, the longest prefix that is mapped, such as `Http` in `Http.x`.
 *
 * A name that the signature writes relative to the scope of its declaration is shown with the
 * path of its entry, such as `EventEmitter.Options` for `Options` in the constructor of
 * `EventEmitter`. The trailing type arguments equal to their defaults are dropped (see
 * {@link dropTopArguments}).
 *
 * The types that the entry shows in place are not linked, as their declarations follow;
 * `unlinked` lists them, and defaults to the types of the `@expandType` tags of the entry.
 *
 * Markdown is parsed within the inline HTML element, so its text is escaped, and `v-pre`
 * prevents Vue from interpolating it. The element is not `<code>`, whose content the link
 * stages treat as code and leave unresolved.
 */
export function typeFormatter(entry: DocsEntry, linkable: (id: string) => boolean = () => false, unlinked?: Set<string>): TypeFormatter {
  const references = entry.references ?? {}
  const expanded = unlinked ?? new Set([entry.doc, ...entry.overloads?.map(overload => overload.doc) ?? []].flatMap(doc => doc?.expands ?? []).map(item => item.id))
  return (type) => {
    type = dropTopArguments(type, entry.typeDefaults)
    // Parts of the type: text, and names of entries with their links, if any.
    const parts: { text: string; id?: string }[] = []
    let last = 0
    const pattern = /(["'`])(?:\\.|(?!\1)[^\\])*\1|(?<![\w$.])[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/g
    for (const match of type.matchAll(pattern)) {
      if (match[1]) continue
      const start = match.index, names = match[0].split('.')
      if (isMemberName(type, start, start + match[0].length)) continue
      for (let length = names.length; length > 0; length--) {
        const name = names.slice(0, length).join('.')
        const id = Object.hasOwn(references, name) ? references[name] : undefined
        if (!id) continue
        const path = id.slice(id.indexOf(':') + 1)
        const text = path !== name && path.endsWith('.' + name) && !path.includes('#') ? path : name
        parts.push({ text: type.slice(last, start) }, { text, id: expanded.has(id) || !linkable(id) ? undefined : id })
        last = start + name.length
        break
      }
    }
    parts.push({ text: type.slice(last) })
    if (!parts.some(part => part.id)) return inlineCode(parts.map(part => part.text).join(''))
    const html = parts.map(part => part.id ? `[${escapeText(part.text)}](<api:${part.id}>)` : escapeText(part.text)).join('')
    return `<span class="api-type" v-pre>${html}</span>`
  }
}

/**
 * Renders the parameters of a call as list items, such as `` `label`: `string` text ``, with
 * the documentation of each parameter. Below a parameter are nested:
 * - the fields of its type, when the documentation expands the type (see `fields`), each with
 *   the documentation of the parameter `a.b` for the field `b` of the parameter `a`, or else
 *   the summary of the field;
 * - the other documented parameters `a.b` of the parameter `a`.
 *
 * The documented parameters shown are removed from `docs`.
 *
 * @param fields - the fields listed below a parameter of the given type, if any
 */
function renderParams(params: Param[], docs: Set<ApiDocParam>, text: (value: string) => string, format: TypeFormatter, fields?: (type: string) => Field[] | undefined) {
  const item = (name: string, type: string | undefined, prefix: string, field?: Field): string => {
    const path = prefix + name
    const own = [...docs].find(doc => doc.name === path)
    if (own) docs.delete(own)
    const expanded = (!prefix && type && fields?.(type)) || []
    const children = expanded.map(field => item(field.name, undefined, path + '.', field))
    children.push(...[...docs]
      .filter(doc => doc.name.startsWith(path + '.') && !doc.name.slice(path.length + 1).includes('.'))
      .map(doc => item(doc.name.slice(path.length + 1), undefined, path + '.')))
    const label = `${inlineCode(name)}:${field?.badge ? ' ' + field.badge : ''}`
    const description = own ? text(own.text) : field?.text && text(field.text)
    const head = typeItem(label, field ? field.code : type && format(type), description || undefined)
    return children.length ? head + '\n' + children.map(child => child.replace(/^/gm, '  ')).join('\n') : head
  }
  return params.map(param => item(param.name, param.type, ''))
}

/**
 * Renders the types of a signature as a list, with the documentation of its parameters and
 * return value for a call:
 * - calls: the parameters (see {@link renderParams}), then `returns:` with the return type,
 *   which is omitted for constructors and for `void` without documentation;
 * - values and type aliases: `type:` with the type;
 * - classes and interfaces: `extends:` and `implements:` with the heritage clauses;
 * - enums of catalogs without their members (see {@link renderEnumMembers}): `members:` with
 *   the members of the signature.
 *
 * Returns an empty string when the signature provides no type.
 *
 * @param docs - the documented parameters not shown yet, of which the shown ones are removed
 * @param returns - the documentation of the return value to show
 * @param format - the formatter of the types (see {@link typeFormatter})
 */
export function renderShape(entry: DocsEntry, shape: Shape | undefined, level: number, docs = new Set<ApiDocParam>(), returns?: string, format = typeFormatter(entry), fields?: (type: string) => Field[] | undefined) {
  const text = docText(level)
  const codes = (list: string[]) => list.map(format).join(', ')
  const items: string[] = []
  switch (shape?.kind) {
    case 'call': {
      items.push(...renderParams(shape.params, docs, text, format, fields))
      const type = entry.kind === 'constructor' || (shape.returns === 'void' && !returns) ? undefined : shape.returns
      if (type || returns) items.push(typeItem(`${LABELS.returns}:`, type && format(type), returns && text(returns)))
      break
    }
    case 'value':
    case 'alias':
      if (shape.type) items.push(typeItem(`${LABELS.type}:`, format(shape.type), undefined))
      break
    case 'declaration':
      if (shape.extends.length) items.push(listItem(`${LABELS.extends}: ${codes(shape.extends)}`))
      if (shape.implements.length) items.push(listItem(`${LABELS.implements}: ${codes(shape.implements)}`))
      break
    case 'enum':
      if (!entry.members && shape.members.length) items.push(listItem(`${LABELS.members}: ${shape.members.map(inlineCode).join(', ')}`))
      break
  }
  return items.join('\n')
}

export interface SignatureGroup {
  signatures: string[]
  doc?: ApiDoc
  /** Whether all signatures of the group belong to deprecated overloads (see {@link ApiOverload.deprecated}). */
  deprecated?: boolean
}

/**
 * Groups the signatures of an entry with their documentation.
 * - Without overloads, the signature forms one group with the entry's documentation.
 * - With overloads, each documented overload starts a group, and the undocumented overloads
 *   following it share its documentation (a shared contract is documented on its first
 *   overload). Undocumented overloads before the first documented one form a group without
 *   documentation.
 * - When no overload is documented, all overloads form one group with the entry's
 *   documentation, which may be inherited from an overridden member.
 *
 * Hidden overloads are grouped like the others, so that their documentation applies to the
 * overloads that share it, and are then removed; groups without signatures are omitted. A group
 * whose signatures all belong to deprecated overloads is deprecated.
 */
export function signatureGroups(entry: DocsEntry): SignatureGroup[] {
  const overloads = entry.overloads ?? []
  if (!overloads.length) return [{ signatures: [entry.signature], doc: entry.doc }]
  const shared = !overloads.some(overload => overload.doc)
  const groups: (SignatureGroup & { flags: boolean[] })[] = []
  for (const { signature, doc, hidden, deprecated } of overloads) {
    if (!groups.length || (!shared && doc)) groups.push({ signatures: [], doc: shared ? entry.doc : doc, flags: [] })
    if (hidden) continue
    groups.at(-1)!.signatures.push(signature)
    groups.at(-1)!.flags.push(!!deprecated)
  }
  return groups.filter(group => group.signatures.length).map(({ flags, ...group }) => {
    return flags.every(Boolean) ? { ...group, deprecated: true } : group
  })
}

/**
 * Renders the members of an enum as a list of their names, explicit values and documentation,
 * such as `` `ACTIVE`: `'active'` text ``. Each item has the anchor of the member as its `id`,
 * such as `cordis-fiberstate.active` for `cordis:FiberState.ACTIVE`, written as an attribute
 * `{#<anchor>}` at the end of its first paragraph, which applies to the list item. Members
 * tagged `@hidden` are omitted, and experimental and deprecated members carry their badges.
 */
export function renderEnumMembers(entry: DocsEntry, level: number) {
  const text = docText(level)
  const items = (entry.members ?? []).filter(member => !member.hidden).map(member => {
    const badge = badges(member) ? ' ' + badges(member) : ''
    const doc = member.doc && [member.doc.summary, member.doc.remarks].filter(Boolean).map(value => text(value!)).join('\n\n')
    const label = inlineCode(member.name) + (member.value || doc ? ':' : '') + badge
    const item = typeItem(label, member.value && inlineCode(member.value), doc || undefined)
    const attrs = ` {#${entryAnchor(`${entry.id}.${member.name}`)}}`
    const end = item.indexOf('\n\n')
    return end < 0 ? item + attrs : item.slice(0, end) + attrs + item.slice(end)
  })
  return items.join('\n')
}

/**
 * Renders an entry: the heading, then the types of the signatures of each signature group (see
 * {@link signatureGroups} and {@link renderShape}) followed by its documentation. An entry with
 * several groups, whose signatures have distinct documentation, such as `ctx.timeout(callback,
 * delay)` and `ctx.timeout(delay)`, renders each group under a heading of its own (see
 * {@link renderHeading}). Within a group:
 * - when the group has several call signatures, the types of each one follow a paragraph of
 *   its name with parameters, such as `` `cli.command(source, desc, config?)` ``; a list would
 *   merge with the list of the previous signature;
 * - the documentation of a parameter is shown on the first signature with that parameter, and
 *   the documentation of the return value on the first signature; documented parameters of no
 *   signature follow the types of the last signature;
 * - the dispatch method of an event (`@dispatch`) follows the types of the last signature in
 *   their list, such as `- dispatch: \`cascade\``;
 * - the expanded types (see {@link groupExpansions}) are shown by their modes: an interface
 *   expanded as a `list` lists its fields below the parameter of its type (see
 *   {@link renderParams}), and the declarations of the types expanded as `code` follow the types
 *   of the signatures in one code block, separated by blank lines;
 * - the members of an enum follow its summary and remarks (see {@link renderEnumMembers}).
 *
 * An interface expanded as a `section` by the entry and placed there (see
 * {@link RenderContext.sectionPlaced}) follows the entry under an h3 of its own, such as
 * `Interface: EventEmitter.Options`, with its members as h4.
 *
 * An entry with a placed mixin (see {@link RenderContext.mixin}), whose documentation the mixin
 * shows, renders only its headings, each followed by `See:` with a link to the mixin (see
 * {@link renderMixin}).
 */
export function renderEntry(entry: DocsEntry, level: number, ctx: RenderContext = {}, code = false) {
  const mixin = ctx.mixin?.(entry.id)
  if (mixin) return renderMixin(entry, mixin, level, ctx)
  const groups = signatureGroups(entry)
  const deprecated = (group?: SignatureGroup) => !!entry.deprecated || !!group?.deprecated
  const sections = new Set<string>()
  const blocks = groups.length < 2
    ? [renderHeading(entry, level, ctx, undefined, deprecated(groups[0])), ...renderGroup(entry, groups[0], level, ctx, sections, code)]
    : groups.map((group, index) => {
        const heading = renderHeading(entry, level, ctx, { signature: group.signatures[0], index }, deprecated(group))
        return [heading, ...renderGroup(entry, group, level, ctx, sections)].join('\n\n')
      })
  // An interface expanded as a section follows as an h3, and its members as h4.
  for (const id of sections) {
    const type = ctx.entry?.(id)
    if (!type) continue
    blocks.push(renderEntry(type, SECTION_LEVEL, ctx), ...(ctx.fields?.(id) ?? []).map(member => renderEntry(member, SECTION_LEVEL + 1, ctx)))
  }
  return blocks.join('\n\n')
}

/**
 * Renders an entry with a placed mixin, which shows its documentation, as its heading followed
 * by a `see` container with a link to the mixin (see {@link seeAlso}). When the entry
 * and the mixin have the same number of signature groups, which an entry expanded by `Pick`
 * has, each group of the entry has a heading of its own, followed by a link to the heading of
 * the corresponding group of the mixin, labeled with its parameters, such as
 * `ctx.timeout(delay)`.
 */
function renderMixin(entry: DocsEntry, mixin: DocsEntry, level: number, ctx: RenderContext) {
  const groups = signatureGroups(entry)
  const targets = signatureGroups(mixin)
  const deprecated = (group?: SignatureGroup) => !!entry.deprecated || !!group?.deprecated
  if (groups.length < 2 || groups.length !== targets.length) {
    return [renderHeading(entry, level, ctx, undefined, groups.length < 2 ? deprecated(groups[0]) : !!entry.deprecated), seeAlso([autolink(mixin.id)])].join('\n\n')
  }
  return groups.map((group, index) => {
    const shape = parseSignature(mixin, targets[index].signatures[0])
    const label = inlineCode(shape?.kind === 'call' ? callName(mixin, shape, ctx) : displayName(mixin, ctx))
    const link = ctx.link?.(mixin.id, index) ?? `api:${mixin.id}`
    const heading = renderHeading(entry, level, ctx, { signature: group.signatures[0], index }, deprecated(group))
    return [heading, seeAlso([`[${label}](<${link}>)`])].join('\n\n')
  }).join('\n\n')
}

/** Renders the types and the documentation of a signature group (see {@link renderEntry}). */
function renderGroup(entry: DocsEntry, group: SignatureGroup | undefined, level: number, ctx: RenderContext, sections: Set<string>, code = false) {
  const members = renderEnumMembers(entry, level)
  if (!group) return members ? [members] : []
  const expands = groupExpansions(entry, group, ctx.entry)
  // A section is rendered under the entry where it is placed. Its heading has an anchor, so the
  // type is linked like other placed entries; the other modes show the type in place.
  for (const item of expands) {
    if (item.mode === 'section' && ctx.sectionPlaced?.(item.id, entry.id)) sections.add(item.id)
  }
  const unlinked = new Set(expands.filter(item => item.mode !== 'section').map(item => item.id))
  const format = typeFormatter(entry, ctx.linkable, unlinked)
  const text = docText(level)
  const shapes = group.signatures.map(signature => parseSignature(entry, signature))
  const typed = shapes.every(shape => shape?.kind === 'call')
  const docs = new Set(typed ? group.doc?.params : [])
  const dispatch = group.doc?.dispatch ?? entry.doc?.dispatch
  // An interface expanded as a `list` lists its fields below the first parameter of its type.
  const listed = new Set<string>()
  const fields = (type: string) => {
    for (const name of typeNames(type)) {
      const id = entry.references?.[name]
      if (!id || listed.has(id) || !expands.some(item => item.id === id && item.mode === 'list')) continue
      const members = ctx.fields?.(id)
      if (!members) continue
      listed.add(id)
      return members.map((member): Field => ({
        name: member.name,
        code: fieldType(member) && typeFormatter(member, ctx.linkable)(fieldType(member)!),
        text: member.doc?.summary,
        badge: badges(member) || undefined,
      }))
    }
  }
  const blocks = shapes.map((shape, index) => {
    // A type alias shown as code has no list of types.
    if (code && shape?.kind === 'alias') return ''
    let list = renderShape(entry, shape, level, docs, index ? undefined : typed ? group.doc?.returns : undefined, format, fields)
    if (index === shapes.length - 1 && docs.size) {
      const rest = [...docs].map(doc => typeItem(`${inlineCode(doc.name)}:`, undefined, text(doc.text)))
      list = [list, ...rest].filter(Boolean).join('\n')
    }
    // The dispatch method of an event follows the types of its last signature.
    if (index === shapes.length - 1 && dispatch) list = [list, listItem(`${LABELS.dispatch}: ${inlineCode(dispatch)}`)].filter(Boolean).join('\n')
    if (shapes.length < 2 || shape?.kind !== 'call') return list
    return inlineCode(callName(entry, shape, ctx)) + (list ? '\n\n' + list : '')
  }).filter(Boolean)
  // The declaration of a type alias shown as code, and the other expansions, except for
  // sections, are shown in one code block.
  const declarations = [
    ...code && entry.kind === 'type' ? group.signatures.map(aliasCode) : [],
    ...expands.filter(item => item.mode !== 'section' && !listed.has(item.id)).map(item => item.code),
  ]
  if (declarations.length) blocks.push(codeBlock(declarations.join('\n\n')))
  if (group.doc) blocks.push(...renderDoc(group.doc, level, typed, members ? [members] : [], ctx))
  else if (members) blocks.push(members)
  return blocks
}

/** The heading level of the entry of a directive (see {@link LEVELS}). */
export function entryLevel(entry: DocsEntry) {
  return isDeclaration(entry) || !/[#.]/.test(entry.path) ? LEVELS.section : LEVELS.member
}

/**
 * Renders the entry of a directive, followed by the hand-written body of the directive and by
 * the members that the directive lists (see {@link listedMembers}):
 * - a directive renders the entry at its level (see {@link entryLevel}) and the members below it;
 * - a flat directive of a declaration renders only the members, under the headings
 *   `Constructor`, `Static Properties`, `Static Methods`, `Instance Properties`, `Instance
 *   Methods` and `Events`, each omitted without members. The declaration is the subject of the page, which introduces it, so its
 *   heading, types and documentation are omitted;
 * - a code directive of a type alias shows its declaration as code (see {@link aliasCode}) in
 *   place of its type, followed by the declarations of the types that it expands as code.
 *
 * @param members - the members in the order of the documentation
 */
export function renderDirective(entry: DocsEntry, members: DocsEntry[], mode: DirectiveMode | undefined, body: string, ctx: RenderContext = {}) {
  const flat = mode === 'flat' && isDeclaration(entry)
  const level = entryLevel(entry)
  const blocks = [flat ? '' : renderEntry(entry, level, ctx, mode === 'code'), body]
  const render = (list: DocsEntry[]) => list.map(member => renderEntry(member, LEVELS.member, ctx))
  if (!flat) {
    blocks.push(...render(members))
  } else {
    const sections = [
      { label: LABELS.constructor, group: 'constructor' },
      { label: LABELS.staticProperty, group: 'staticProperty' },
      { label: LABELS.staticMethod, group: 'staticMethod' },
      { label: LABELS.property, group: 'property' },
      { label: LABELS.method, group: 'method' },
      { label: LABELS.event, group: 'event' },
    ]
    for (const { label, group } of sections) {
      const list = members.filter(member => memberGroup(member) === group)
      if (list.length) blocks.push(`${'#'.repeat(LEVELS.section)} ${label}`, ...render(list))
    }
  }
  return blocks.filter(Boolean).join('\n\n')
}
