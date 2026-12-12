import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import type { ViteDevServer } from 'vite'
import type { Plugin, SiteConfig } from 'vitepress'
import type { Source } from '@cordisjs/docs-cli'
import type { MountTable } from '@cordisjs/docs-cli'
import { Stage, type SourceTransform } from '../source-transforms/index.ts'
import { catalogFile, loadCatalogs, type CatalogEntry } from './catalog.ts'
import { expandApiDocs, formatErrors } from './expand.ts'
import { buildIndex, type LinkContext, type Placement } from './links.ts'

export interface ApiDocsOptions {
  /** Absolute VitePress source directory. */
  srcDir: string
  sources: Source[]
  mounts: MountTable
  /** The URL at which the site is published, without a trailing slash (see {@link LinkContext.publicUrl}). */
  publicUrl?: string
  /** The title of the page at a site path or of its heading, if any (see {@link LinkContext.pageTitle}). */
  pageTitle?: (path: string, hash?: string) => string | undefined
  /**
   * Called in dev after a catalog or a directive changes and the affected pages are reloaded,
   * such as to rebuild the page graph, whose links include the expanded API links.
   */
  onChange?: () => void
}

/** Changes within this interval cause a single update. */
const DEBOUNCE_MS = 150

/** Pages that may depend on the catalogs or the directive index. */
const USES_API = /^ {0,3}:{3,}\s*api\b|api:/im

/**
 * Creates the API documentation of the site, which provides:
 * - `transform`: the source transform that resolves `api:` links and expands `::: api`
 *   directives, in the `Directives` stage;
 * - `plugin`: the Vite plugin that loads the catalogs and the directive index when the config
 *   is resolved, and updates them in dev;
 * - `load`: loads the catalogs and the directive index of the given pages directly.
 *
 * Catalog errors and page errors, such as unknown entries, fail the build. In dev, they are
 * logged, and the transform renders the fallbacks of invalid content (see {@link expandApiDocs}).
 * The transform is strict until the plugin resolves the config of a dev server.
 */
export function createApiDocs({ srcDir, sources, mounts, publicUrl, pageTitle, onChange }: ApiDocsOptions) {
  const ctx: LinkContext = { entries: new Map<string, CatalogEntry>(), index: new Map<string, Placement>(), mounts, publicUrl, pageTitle }
  let loaded = false
  let strict = true
  let warn = (message: string) => console.warn(message)
  /** Pages that contain directives or `api:` links. */
  let users = new Set<string>()

  function scan(pages: string[]) {
    const contents: { file: string; source: string }[] = []
    for (const file of pages) {
      try {
        contents.push({ file, source: readFileSync(resolve(srcDir, file), 'utf8') })
      } catch {}
    }
    ctx.index = buildIndex(contents, ctx.entries)
    users = new Set(contents.filter(page => USES_API.test(page.source)).map(page => page.file))
  }

  /**
   * Loads the catalogs and builds the directive index of the pages.
   *
   * @param pages - page paths relative to `srcDir`
   * @returns the catalog errors
   */
  function load(pages: string[]) {
    const catalogs = loadCatalogs(sources)
    ctx.entries = catalogs.entries
    scan(pages)
    loaded = true
    return catalogs.errors
  }

  const transform: SourceTransform = {
    name: 'api-docs',
    stage: Stage.Directives,
    transform(source, { file }) {
      if (!loaded) throw new Error('API documentation used before the catalogs are loaded')
      const { text, errors } = expandApiDocs(source, file, ctx)
      if (!errors.length) return text
      if (strict) throw new Error(formatErrors(file, errors))
      warn(formatErrors(file, errors))
      return text
    },
  }

  function digest() {
    return JSON.stringify([[...ctx.entries.values()].map(item => item.entry), [...ctx.index]])
  }

  function plugin(): Plugin {
    let site: SiteConfig | undefined
    let server: ViteDevServer | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let state = ''
    // Catalog files, as configured and by real path as reported by the watcher.
    const catalogs = new Set(sources.flatMap(source => {
      const file = catalogFile(source)
      return existsSync(source.dir) ? [file, resolve(realpathSync(source.dir), relative(source.dir, file))] : [file]
    }))
    const watched = [srcDir, ...sources.filter(source => existsSync(source.dir)).map(source => realpathSync(source.dir))]

    async function update(reloadCatalogs: boolean) {
      if (!site || !server) return
      if (reloadCatalogs) {
        const errors = load(site.pages)
        if (errors.length) site.logger.error(errors.join('\n'))
      } else {
        scan(site.pages)
      }
      const next = digest()
      if (next === state) return
      state = next
      // The sources of dependent pages are unchanged, so VitePress's render cache must be renewed.
      ;(site as SiteConfig & { __dirty?: boolean }).__dirty = true
      const client = server.environments.client
      const reloads = [...users].map(file => client.moduleGraph.getModuleById(`${site!.srcDir}/${file}`))
        .filter(mod => !!mod)
        .map(mod => client.reloadModule(mod))
      await Promise.all(reloads)
      site.logger.info(`api docs: ${reloadCatalogs ? 'catalogs' : 'directives'} updated, ${reloads.length} page(s) reloaded`, { timestamp: true })
      onChange?.()
    }

    let pendingCatalogs = false
    function queue(reloadCatalogs: boolean) {
      // A pending catalog reload is kept when a page change follows it within the interval.
      pendingCatalogs ||= reloadCatalogs
      clearTimeout(timer)
      timer = setTimeout(() => {
        const value = pendingCatalogs
        pendingCatalogs = false
        update(value).catch(error => site?.logger.error(`api docs: update failed\n${error}`))
      }, DEBOUNCE_MS)
    }

    return {
      name: 'cordis:api-docs',
      // Synchronous, so that the index is ready before other plugins parse pages in this hook.
      configResolved(config) {
        site = (config as typeof config & { vitepress?: SiteConfig }).vitepress
        strict = config.command === 'build'
        if (site) warn = message => site!.logger.warn(message, { timestamp: true })
        // VitePress resolves the Vite config of the client and SSR builds with the same plugins.
        if (!site || loaded) return
        const errors = load(site.pages)
        if (errors.length) {
          if (config.command === 'build') throw new Error(errors.join('\n'))
          site.logger.error(errors.join('\n'))
        }
        state = digest()
      },
      configureServer(value) {
        server = value
        server.watcher.add([...catalogs])
        server.watcher.on('all', (_event, file) => {
          if (catalogs.has(file)) queue(true)
        })
      },
      hotUpdate({ file }) {
        if (this.environment.name !== 'client' || !file.endsWith('.md')) return
        const inside = watched.some(dir => {
          const path = relative(dir, file)
          return path && !path.startsWith('..' + sep) && path !== '..'
        })
        // Runs after VitePress's own hook, which updates the page list on creation and deletion.
        if (inside) queue(false)
      },
    }
  }

  return { transform, plugin, load, context: () => ctx }
}
