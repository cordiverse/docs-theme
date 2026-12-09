import { posix } from 'node:path'
import { SITE, SITE_REPO, SRC_DIR, type Source } from './sources.ts'
import type { DocsConfig, FragmentRef, SidebarEntry, SiteConfigFile } from './config.ts'

/** A sidebar fragment of a source, mounted at a URL path of the site. */
export interface Mount {
  /** Mount URL, starting and ending with `/`, such as `/guide/cordis/`. */
  url: string
  /** Mount point relative to `SRC_DIR`, such as `guide/cordis`. */
  dir: string
  source: Source
  /** Directory directly under the content directory of the source, such as `guide`. */
  fragment: string
  entries: SidebarEntry[]
}

/** The location of a file of a mounted source. */
export interface SourceLocation {
  mount: Mount
  /** Path relative to the content directory of the source, such as `guide/core/context.md`. */
  path: string
}

/** A resolved sidebar item; paths are relative to `SRC_DIR`. */
export type LayoutEntry =
  | { kind: 'page'; file: string }
  | { kind: 'group'; text: string; items: LayoutEntry[] }
  | { kind: 'link'; file: string; items: LayoutEntry[] }

/** A sidebar of the site with its items resolved to pages. */
export interface SidebarLayout {
  /** URL path starting and ending with `/`. */
  key: string
  entries: LayoutEntry[]
}

/**
 * Resolves the mounts declared by the sources of `site.yaml`. A fragment that the source does
 * not declare is skipped with a warning, so that a site can name the fragments of a source that
 * has not published them yet. Errors: two fragments at the same mount path, or one inside another.
 */
export function resolveMounts(site: SiteConfigFile, docs: Map<string, DocsConfig>) {
  const mounts: Mount[] = []
  const errors: string[] = []
  const warnings: string[] = []
  for (const source of site.sources) {
    const config = docs.get(source.id)
    for (const [fragment, { url, line }] of source.mounts) {
      const where = `${site.file}:${line}`
      // A source whose docs.yaml cannot be read has already been reported.
      if (!config) continue
      const declared = config.fragments.get(fragment)
      if (!declared) {
        warnings.push(`${where}: ${source.id} does not declare fragment "${fragment}"; skipping ${url}`)
        continue
      }
      // Each fragment is a directory link, so mounts can neither share a path nor nest.
      const conflict = mounts.find(mount => mount.url.startsWith(url) || url.startsWith(mount.url))
      if (conflict) {
        const relation = conflict.url === url ? 'is also mounted at' : 'overlaps the mount of'
        errors.push(`${where}: ${source.id}:${fragment} cannot be mounted at ${url}: ${conflict.source.id}:${conflict.fragment} ${relation} ${conflict.url}`)
        continue
      }
      mounts.push({ url, dir: url.slice(1, -1), source, fragment, entries: declared.entries })
    }
  }
  return { mounts, errors, warnings }
}

/**
 * Resolves the sidebars of `site.yaml`: included fragments are spliced in, and site pages are
 * resolved against the directory of the sidebar key. Errors:
 * - an included fragment that is not mounted, or whose mount is not under the sidebar key;
 * - a fragment included in several sidebars;
 * - a site page that lies inside a mount or does not exist.
 */
export function resolveSidebars(site: SiteConfigFile, mounts: Mount[], exists: (file: string) => boolean) {
  const errors: string[] = []
  const included = new Map<Mount, string>()

  /** Returns the mount of an included fragment, or records an error. */
  function include(key: string, ref: FragmentRef): Mount | undefined {
    const where = `${site.file}:${ref.line}`
    const name = `${ref.source}:${ref.fragment}`
    const fail = (message: string) => void errors.push(`${where}: ${message}`)
    const mount = mounts.find(mount => mount.source.id === ref.source && mount.fragment === ref.fragment)
    if (!mount) {
      const source = site.sources.find(source => source.id === ref.source)
      if (!source) return fail(`unknown source "${ref.source}"`)
      // A declared mount that failed to resolve has already been reported.
      if (source.mounts.has(ref.fragment)) return
      return fail(`${name} is not mounted; declare it in the "mounts" of source "${ref.source}"`)
    }
    if (!mount.url.startsWith(key)) return fail(`${name} is mounted at ${mount.url}, outside sidebar ${key}`)
    const other = included.get(mount)
    if (other) return fail(`${name} is already included in sidebar ${other}`)
    included.set(mount, key)
    return mount
  }

  /** Resolves items whose paths are relative to `base`; site items are checked. */
  function resolveEntries(entries: SidebarEntry[], base: string, key?: string): LayoutEntry[] {
    const fileOf = (path: string, line: number) => {
      const file = posix.join(base, path)
      if (key !== undefined) {
        const inside = mounts.find(mount => file.startsWith(mount.dir + '/'))
        if (inside) errors.push(`${site.file}:${line}: site page ${SRC_DIR}/${file} lies inside the mount of ${inside.source.id}:${inside.fragment}`)
        else if (!exists(file)) errors.push(`${site.file}:${line}: ${SRC_DIR}/${file} does not exist`)
      }
      return file
    }
    return entries.flatMap((entry): LayoutEntry[] => {
      switch (entry.kind) {
        case 'page': return [{ kind: 'page', file: fileOf(entry.path, entry.line) }]
        case 'group': return [{ kind: 'group', text: entry.text, items: resolveEntries(entry.items, base, key) }]
        case 'link': return [{ kind: 'link', file: fileOf(entry.path, entry.line), items: resolveEntries(entry.items, base, key) }]
        case 'include': {
          const mount = include(key!, entry.ref)
          return mount ? resolveEntries(mount.entries, mount.dir) : []
        }
      }
    })
  }

  const sidebars = site.sidebars.map((sidebar): SidebarLayout => {
    if (sidebar.kind === 'items') return { key: sidebar.key, entries: resolveEntries(sidebar.entries, sidebar.key.slice(1), sidebar.key) }
    const mount = include(sidebar.key, sidebar.ref)
    return { key: sidebar.key, entries: mount ? resolveEntries(mount.entries, mount.dir) : [] }
  }).filter(sidebar => sidebar.entries.length > 0)
  return { sidebars, errors }
}

/** Maps between page paths of the site and file paths of the sources. */
export class MountTable {
  constructor(readonly mounts: Mount[]) {}

  /** Returns the source location of a path relative to `SRC_DIR`, or `undefined` for site files. */
  locate(file: string): SourceLocation | undefined {
    const mount = this.mounts.find(mount => file.startsWith(mount.dir + '/'))
    if (mount) return { mount, path: `${mount.fragment}/${file.slice(mount.dir.length + 1)}` }
  }

  /**
   * Returns the site path (relative to `SRC_DIR`) of a path relative to a source's content
   * directory, or an error when the source is unknown or the path is not mounted.
   * A trailing slash is kept.
   */
  resolve(sourceId: string, path: string): { file: string } | { error: string } {
    if (sourceId === SITE) return { file: path }
    if (!this.mounts.some(mount => mount.source.id === sourceId)) return { error: `source "${sourceId}" has no mounted fragment` }
    const [fragment, ...rest] = path.split('/')
    const mount = this.mounts.find(mount => mount.source.id === sourceId && mount.fragment === fragment)
    if (!mount) return { error: `${sourceId}:${fragment} is not mounted in site.yaml` }
    return { file: posix.join(mount.dir, ...rest) + (path.endsWith('/') && rest.length ? '/' : '') }
  }

  /** Returns the GitHub repository and repository path of a page. */
  repositoryFile(file: string): { repo: string; path: string } {
    const location = this.locate(file)
    if (!location) return { repo: SITE_REPO, path: `${SRC_DIR}/${file}` }
    return { repo: location.mount.source.repo, path: `${location.mount.source.path}/${location.path}` }
  }
}
