import { existsSync, realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { relative, resolve, sep } from 'node:path'
import type MarkdownIt from 'markdown-it'
import { createMarkdownRenderer, type DefaultTheme, type PageData, type Plugin, type SiteConfig } from 'vitepress'
import { SRC_DIR, type Source } from '@cordisjs/docs-cli'
import { validateLayout, type SiteLayout } from '@cordisjs/docs-cli'
import { deadLinks } from './dead-links.ts'
import { buildGraph, type Graph, type ParsedPage } from './graph.ts'
import { buildSidebar, navNodes } from './navigation.ts'
import { parsePage } from './parse.ts'
import { walkTree } from './tree.ts'
import { TREE_MODULE, type SiteDataPayload } from './types.ts'
import { fileToUrl } from './url.ts'
import { createWatcher, type Rebuild } from './watch.ts'

export interface PageGraphOptions {
  /** Site root, containing `site.yaml`. */
  root: string
  sources: Source[]
  layout: SiteLayout
}

/**
 * Drops the navigation items whose internal link is not a page, and the groups left without
 * items, so that a site can name the pages of a source that has not published them yet.
 */
export function pruneNav(nav: unknown[], urls: Set<string>) {
  const warnings: string[] = []
  const prune = (items: unknown[]): unknown[] => items.flatMap((item: any): unknown[] => {
    const children: unknown[] | undefined = Array.isArray(item?.items) ? prune(item.items) : undefined
    const link: unknown = item?.link
    const internal = typeof link === 'string' && link.startsWith('/') && !link.startsWith('//')
    if (internal && !urls.has(fileToUrl(link.slice(1)))) {
      warnings.push(`site.yaml: navigation item "${item.text}" links to ${link}, which is not a page; skipping it`)
      return []
    }
    if (children && !children.length) return []
    return [children ? { ...item, items: children } : item]
  })
  return { nav: prune(nav), warnings }
}

/**
 * Creates the page graph of the site, which provides:
 * - `markdown`: the Markdown plugin that marks dead links;
 * - `plugin`: the Vite plugin that generates the sidebar and navigation, serves the page tree
 *   and updates both in dev;
 * - `transformPageData`: adds the links and backlinks of each page to its page data;
 * - `current`: returns the latest graph, which is available after the Vite config is resolved.
 */
export function createPageGraph({ root, sources, layout }: PageGraphOptions) {
  const srcDir = resolve(root, SRC_DIR)
  // Directories whose Markdown files may change the graph, by real path as reported by the watcher.
  const watched = [srcDir, ...sources.filter(source => existsSync(source.dir)).map(source => realpathSync(source.dir))]
  // Updated in place, as the dead link plugin reads it at render time.
  const urls = new Set<string>()
  let graph: Graph | undefined
  let renderer: Promise<MarkdownIt> | undefined

  /** The navigation with the items of unpublished pages removed. */
  let nav: unknown[] = layout.nav
  let navWarnings: string[] = []

  function siteData(graph: Graph): SiteDataPayload {
    const titleOf = (file: string) => graph.titles.get(file) ?? file
    return { sidebar: buildSidebar(layout.sidebars, titleOf), nav: nav as DefaultTheme.NavItem[], tree: graph.tree }
  }

  /**
   * Parses all pages known to VitePress and rebuilds the graph. The errors include invalid
   * pages, fragments that do not match their content directories, and navigation links to
   * missing pages.
   */
  async function rebuild(site: SiteConfig): Promise<Rebuild & { errors: string[] }> {
    renderer ??= createMarkdownRenderer(site.srcDir, site.markdown, site.site.base, site.logger)
    const md = await renderer
    const pages: ParsedPage[] = []
    const files = new Map<string, string>()
    const errors: string[] = []
    for (const file of site.pages) {
      let source: string
      try {
        source = await readFile(resolve(srcDir, file), 'utf8')
      } catch {
        continue
      }
      try {
        pages.push(parsePage(md, source, file, srcDir))
      } catch (error) {
        // The page still exists; its own render reports the same error.
        errors.push(error instanceof Error ? error.message : String(error))
        pages.push({ file, h1: '', links: [] })
      }
      files.set(fileToUrl(file), file)
    }
    const pruned = pruneNav(layout.nav, new Set(files.keys()))
    nav = pruned.nav
    graph = buildGraph(pages, { ...layout, nav })
    errors.push(...validateLayout(layout))
    navWarnings = pruned.warnings
    urls.clear()
    for (const url of graph.urls) urls.add(url)
    return { graph, files, data: siteData(graph), errors }
  }

  function markdown(md: MarkdownIt) {
    md.use(deadLinks, { srcDir, urls })
  }

  function transformPageData(pageData: PageData) {
    if (!graph) return
    const url = fileToUrl(pageData.relativePath)
    pageData.outlinks = graph.outlinks[url] ?? []
    pageData.backlinks = graph.backlinks[url] ?? []
    pageData.externalLinks = graph.external[url] ?? []
  }

  function plugin(): Plugin {
    let watcher: ReturnType<typeof createWatcher> | undefined
    return {
      name: 'cordis:page-graph',
      resolveId(id) {
        if (id === TREE_MODULE) return '\0' + TREE_MODULE
      },
      load(id) {
        if (id !== '\0' + TREE_MODULE) return
        if (!graph) throw new Error(`${TREE_MODULE} loaded before the page graph is built`)
        return `export default ${JSON.stringify(graph.tree)}`
      },
      async configResolved(config) {
        const site = (config as typeof config & { vitepress?: SiteConfig }).vitepress
        if (!site) return
        // VitePress resolves the Vite config of the client and SSR builds with the same plugins.
        if (!graph) {
          const { graph: initial, data, errors } = await rebuild(site)
          if (errors.length) {
            if (config.command === 'build') throw new Error(errors.join('\n'))
            site.logger.error(errors.join('\n'))
          }
          for (const warning of navWarnings) site.logger.warn(warning)
          for (const { file, line, href, url } of initial.dead) {
            site.logger.warn(`Dead link "${href}" in ${SRC_DIR}/${file}${line ? ':' + line : ''}: ${url} does not exist`)
          }
          site.site.themeConfig.sidebar = data.sidebar
          site.site.themeConfig.nav = data.nav
          if (config.command === 'serve') {
            watcher = createWatcher({
              site,
              rebuild: async () => {
                const result = await rebuild(site)
                if (result.errors.length) site.logger.error(result.errors.join('\n'))
                return result
              },
            })
            watcher.seed(initial, data)
          }
        }
      },
      configureServer(server) {
        watcher?.setServer(server)
      },
      hotUpdate({ file }) {
        if (this.environment.name !== 'client' || !file.endsWith('.md')) return
        const inside = watched.some(dir => {
          const path = relative(dir, file)
          return path && !path.startsWith('..' + sep) && path !== '..'
        })
        // Runs after VitePress's own hook, which updates the page list on creation and deletion.
        if (inside) watcher?.schedule()
      },
    }
  }

  return { markdown, plugin, transformPageData, current: () => graph }
}
