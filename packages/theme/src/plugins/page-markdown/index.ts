import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Plugin, SiteConfig } from 'vitepress'
import type { Graph } from '../page-graph/graph.ts'
import type { SourcePipeline } from '../source-transforms/index.ts'
import { exportPage } from './export.ts'

export interface PageMarkdownOptions {
  pipeline: SourcePipeline
  /** Returns the current page graph. */
  graph: () => Graph | undefined
}

/**
 * Emits the Markdown output of every page at its path, such as `guide/foo.md` for `/guide/foo`
 * and `guide/index.md` for `/guide/`. The dev server serves the same content at the same URLs.
 */
export function pageMarkdown({ pipeline, graph }: PageMarkdownOptions): Plugin {
  let site: SiteConfig | undefined
  let ssr = false

  /** Builds the output of a page from its current source. */
  async function render(file: string) {
    const current = graph()
    if (!site || !current) throw new Error('page markdown rendered before the page graph is built')
    const source = await readFile(resolve(site.srcDir, file), 'utf8')
    return exportPage(source, { file }, { pipeline, graph: current, base: site.site.base })
  }

  return {
    name: 'cordis:page-markdown',
    configResolved(config) {
      site = (config as typeof config & { vitepress?: SiteConfig }).vitepress
      ssr = !!config.build.ssr
    },
    async generateBundle() {
      // The client build writes to the output directory; the SSR build to a temporary one.
      if (ssr || !site) return
      for (const file of site.pages) {
        this.emitFile({ type: 'asset', fileName: file, source: await render(file) })
      }
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        // Earlier middlewares may have rewritten `req.url`.
        const [path, query] = ((req as typeof req & { originalUrl?: string }).originalUrl ?? req.url ?? '').split('?')
        // Module requests of Vite and VitePress carry a query or start with `/@`.
        if (!site || query !== undefined || !path.endsWith('.md') || path.startsWith('/@')) return next()
        let file: string
        try {
          file = decodeURIComponent(path.slice(site.site.base.length))
        } catch {
          return next()
        }
        if (!site.pages.includes(file)) return next()
        try {
          const body = await render(file)
          res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
          res.end(body)
        } catch (error) {
          next(error)
        }
      })
    },
  }
}
