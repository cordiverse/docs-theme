import { readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { isScalar, type Node } from 'yaml'
import { parseSources, SITE_FILE, SOURCES_DIR, type Source } from './sources.ts'
import { YamlFile } from './yaml.ts'

/** A fragment reference `<source>:<fragment>` in `site.yaml`. */
export interface FragmentRef {
  source: string
  fragment: string
  line: number
}

/**
 * A sidebar item. Paths are relative to the fragment directory in `docs.yaml`, and to the
 * directory of the sidebar key in `site.yaml`, where top-level `include` items are also allowed.
 */
export type SidebarEntry =
  | { kind: 'page'; path: string; line: number }
  | { kind: 'group'; text: string; items: SidebarEntry[]; line: number }
  | { kind: 'link'; path: string; items: SidebarEntry[]; line: number }
  | { kind: 'include'; ref: FragmentRef; line: number }

/** The parsed `docs.yaml` of a source. */
export interface DocsConfig {
  source: Source
  /** Path of `docs.yaml` in messages, relative to the site root. */
  file: string
  /** Sidebar fragments by name, i.e. by directory directly under the content directory. */
  fragments: Map<string, { entries: SidebarEntry[]; line: number }>
}

/**
 * A sidebar of `site.yaml`:
 * - `fragment`: one fragment mounted at the key, used as the whole sidebar;
 * - `items`: a sidebar of site pages, groups and included fragments.
 */
export type SidebarConfig =
  | { key: string; line: number; kind: 'fragment'; ref: FragmentRef }
  | { key: string; line: number; kind: 'items'; entries: SidebarEntry[] }

/** A navigation item, in the shape of VitePress's `DefaultTheme.NavItem`. */
export interface NavItem {
  text?: string
  link?: string
  items?: NavItem[]
  [key: string]: unknown
}

/** The parsed `site.yaml`. */
export interface SiteConfigFile {
  /** Path of `site.yaml` in messages. */
  file: string
  sources: Source[]
  /** Top navigation, passed to VitePress as-is. */
  nav: NavItem[]
  /** Sidebars in order; keys are URL paths starting and ending with `/`. */
  sidebars: SidebarConfig[]
  /** The URL at which the site is published, without a trailing slash, such as `https://cordis.dev`. */
  publicUrl?: string
}

export const DOCS_FILE = 'docs.yaml'
export { SITE_FILE }

const SEGMENT = /^[\w.-]+$/
const isSegments = (value: string) => value.split('/').every(part => SEGMENT.test(part) && part !== '.' && part !== '..')

/** Directories skipped when listing the pages of a fragment. */
export const skipDirectory = (name: string) => name.startsWith('.') || name === 'node_modules'

function parseRef(yaml: YamlFile, node: Node | null, ref: string): FragmentRef | undefined {
  const match = ref.match(/^([^:\s]+):([^:\s/]+)$/)
  if (!match) return yaml.error(node, `invalid fragment reference "${ref}", expected <source>:<fragment>`)
  return { source: match[1], fragment: match[2], line: yaml.line(node) }
}

function readPagePath(yaml: YamlFile, node: Node | null, what: string) {
  const path = yaml.string(node, what)
  if (path === undefined) return
  if (!isSegments(path) || !path.endsWith('.md')) {
    return yaml.error(node, `invalid page "${path}", expected a relative path of a .md file`)
  }
  return path
}

/**
 * Reads a list of sidebar items:
 * - a page path;
 * - `{ text, items }`, a non-clickable group;
 * - `{ link, items }`, a group linking to a page;
 * - `{ include: <source>:<fragment> }`, only at the top level of a `site.yaml` sidebar.
 *
 * @param site - the items belong to `site.yaml`
 * @param nested - the items belong to a group
 */
function readEntries(yaml: YamlFile, node: Node | null, what: string, site: boolean, nested = false): SidebarEntry[] {
  const entries: SidebarEntry[] = []
  for (const item of yaml.seq(node, what) ?? []) {
    const line = yaml.line(item)
    if (isScalar(item)) {
      const path = readPagePath(yaml, item, 'a page')
      if (path !== undefined) entries.push({ kind: 'page', path, line })
      continue
    }
    const count = yaml.errors.length
    const fields = yaml.map(item, 'a sidebar item', site ? ['text', 'link', 'items', 'include'] : ['text', 'link', 'items'])
    // An item with unknown keys is reported once.
    if (!fields || yaml.errors.length > count) continue
    if (fields.has('include')) {
      if (nested) {
        yaml.error(item, 'include items are only allowed at the top level of a sidebar')
        continue
      }
      if (fields.size !== 1) {
        yaml.error(item, 'an include item must have only "include"')
        continue
      }
      const ref = yaml.string(fields.get('include')!.value, '"include"')
      if (ref === undefined) continue
      const parsed = parseRef(yaml, fields.get('include')!.value, ref)
      if (parsed) entries.push({ kind: 'include', ref: parsed, line })
      continue
    }
    const hasText = fields.has('text'), hasLink = fields.has('link')
    if (hasText === hasLink || !fields.has('items')) {
      yaml.error(item, 'a sidebar group must have "items" and exactly one of "text" and "link"')
      continue
    }
    const items = readEntries(yaml, fields.get('items')!.value, '"items"', site, true)
    if (hasText) {
      const text = yaml.string(fields.get('text')!.value, '"text"')
      if (text !== undefined) entries.push({ kind: 'group', text, items, line })
    } else {
      const path = readPagePath(yaml, fields.get('link')!.value, '"link"')
      if (path !== undefined) entries.push({ kind: 'link', path, items, line })
    }
  }
  return entries
}

/**
 * Reads `docs.yaml` of a source. Errors, with their locations:
 * - the source is not linked, or `docs.yaml` is missing or invalid;
 * - unknown keys, invalid items and paths;
 * - a fragment that is not a directory directly under the content directory.
 */
export function readDocsConfig(root: string, source: Source): { config?: DocsConfig; errors: string[] } {
  const display = relative(root, join(source.dir, DOCS_FILE))
  let text: string
  try {
    statSync(source.dir)
  } catch {
    return { errors: [`${SOURCES_DIR}/${source.id}: source "${source.id}" is not linked; run \`yarn sources link\` or \`yarn sources clone\``] }
  }
  try {
    text = readFileSync(join(source.dir, DOCS_FILE), 'utf8')
  } catch {
    return { errors: [`${display}: missing; every source declares its sidebar fragments in ${DOCS_FILE}`] }
  }
  const yaml = new YamlFile(display, text)
  const config: DocsConfig = { source, file: display, fragments: new Map() }
  if (!yaml.errors.length) {
    const top = yaml.map(yaml.root, DOCS_FILE, ['sidebar'])
    const sidebar = top?.get('sidebar')
    const fragments = sidebar ? yaml.map(sidebar.value, '"sidebar"') : yaml.error(yaml.root, '"sidebar" is required')
    for (const [name, { key, value }] of fragments ?? []) {
      let isDir = false
      try {
        isDir = SEGMENT.test(name) && !skipDirectory(name) && statSync(join(source.dir, name)).isDirectory()
      } catch {}
      if (!isDir) {
        yaml.error(key, `fragment "${name}" is not a directory directly under the content directory`)
        continue
      }
      config.fragments.set(name, { entries: readEntries(yaml, value, `fragment "${name}"`, false), line: yaml.line(key) })
    }
  }
  return { config, errors: yaml.errors }
}

/** Reads `site.yaml` under the site root: the sources, the navigation, the sidebars and the public URL. */
export function readSiteConfig(root: string): { config?: SiteConfigFile; errors: string[] } {
  let text: string
  try {
    text = readFileSync(join(root, SITE_FILE), 'utf8')
  } catch {
    return { errors: [`${SITE_FILE}: missing`] }
  }
  const yaml = new YamlFile(SITE_FILE, text)
  if (yaml.errors.length) return { errors: yaml.errors }
  const config: SiteConfigFile = { file: SITE_FILE, sources: [], nav: [], sidebars: [] }
  const top = yaml.map(yaml.root, SITE_FILE, ['sources', 'nav', 'sidebar', 'publicUrl'])
  const sources = top?.get('sources')
  if (sources) config.sources = parseSources(yaml, sources.value, root)
  const publicUrl = top?.get('publicUrl')
  if (publicUrl) {
    const url = yaml.string(publicUrl.value, '"publicUrl"')
    if (url !== undefined && !/^https?:\/\/[^/?#\s]+(?:\/[^?#\s]*)?$/.test(url)) {
      yaml.error(publicUrl.value, `invalid publicUrl "${url}", expected an http(s) URL without query and hash`)
    } else if (url !== undefined) {
      config.publicUrl = url.replace(/\/+$/, '')
    }
  }
  const nav = top?.get('nav')
  if (nav && yaml.seq(nav.value, '"nav"')) config.nav = (nav.value as Node).toJSON() as NavItem[]
  const sidebar = top?.get('sidebar')
  for (const [key, { key: keyNode, value }] of (sidebar && yaml.map(sidebar.value, '"sidebar"')) ?? []) {
    if (!/^\/(?:[\w.-]+\/)*$/.test(key) || (key !== '/' && !isSegments(key.slice(1, -1)))) {
      yaml.error(keyNode, `invalid sidebar key "${key}", expected a URL path starting and ending with /`)
      continue
    }
    const line = yaml.line(keyNode)
    if (isScalar(value)) {
      const text = yaml.string(value, `sidebar "${key}"`)
      const ref = text === undefined ? undefined : parseRef(yaml, value, text)
      if (ref) config.sidebars.push({ key, line, kind: 'fragment', ref })
    } else {
      config.sidebars.push({ key, line, kind: 'items', entries: readEntries(yaml, value, `sidebar "${key}"`, true) })
    }
  }
  return { config, errors: yaml.errors }
}
