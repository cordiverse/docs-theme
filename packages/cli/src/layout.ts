import { existsSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { SRC_DIR, type Source } from './sources.ts'
import { DOCS_FILE, readDocsConfig, readSiteConfig, SITE_FILE, type DocsConfig, type NavItem } from './config.ts'
import { MountTable, resolveMounts, resolveSidebars, type SidebarLayout } from './mounts.ts'
import { checkIgnored, syncMounts } from './sync.ts'
import { validateFragments } from './validate.ts'

export type { DocsConfig, SidebarEntry } from './config.ts'
export { MountTable, type LayoutEntry, type Mount, type SidebarLayout, type SourceLocation } from './mounts.ts'

/** The navigation, sidebars and mounts declared by `site.yaml` and the `docs.yaml` of the sources. */
export interface SiteLayout {
  sources: Source[]
  nav: NavItem[]
  sidebars: SidebarLayout[]
  mounts: MountTable
  docs: DocsConfig[]
  /** Configuration errors, with their locations. */
  errors: string[]
  warnings: string[]
  /** Configuration files whose changes require reloading the config, by real path. */
  deps: string[]
  /** The URL at which the site is published, without a trailing slash (see `publicUrl` of `site.yaml`). */
  publicUrl?: string
}

/**
 * Reads `site.yaml` and the `docs.yaml` of every source, resolves the mounts and sidebars, and
 * synchronizes the mount points under `docs/`. Errors are collected rather than thrown, so that
 * a dev server can start and report them.
 */
export function loadLayout(root: string): SiteLayout {
  const errors: string[] = []
  const deps = [resolve(root, SITE_FILE)]
  const site = readSiteConfig(root)
  errors.push(...site.errors)
  const sources = site.config?.sources ?? []

  const docs = new Map<string, DocsConfig>()
  for (const source of sources) {
    const file = join(source.dir, DOCS_FILE)
    // The watcher reports the real path of a file inside a linked checkout.
    deps.push(existsSync(file) ? realpathSync(file) : file)
    const result = readDocsConfig(root, source)
    errors.push(...result.errors)
    if (result.config) docs.set(source.id, result.config)
  }

  const srcDir = resolve(root, SRC_DIR)
  const { mounts, errors: mountErrors, warnings: mountWarnings } = site.config
    ? resolveMounts(site.config, docs)
    : { mounts: [], errors: [], warnings: [] }
  const { sidebars, errors: sidebarErrors } = site.config
    ? resolveSidebars(site.config, mounts, file => existsSync(join(srcDir, file)))
    : { sidebars: [], errors: [] }
  errors.push(...mountErrors, ...sidebarErrors, ...syncMounts(root, mounts))
  const warnings = [...mountWarnings, ...checkIgnored(root, mounts)]

  return {
    sources,
    nav: site.config?.nav ?? [],
    sidebars,
    mounts: new MountTable(mounts),
    docs: [...docs.values()],
    errors,
    warnings,
    deps,
    ...(site.config?.publicUrl ? { publicUrl: site.config.publicUrl } : {}),
  }
}

/** Validates the mounted fragments against their content directories; others are not built. */
export function validateLayout(layout: SiteLayout) {
  return layout.docs.flatMap(config => validateFragments(config, layout.mounts.mounts
    .filter(mount => mount.source === config.source)
    .map(mount => mount.fragment)))
}
