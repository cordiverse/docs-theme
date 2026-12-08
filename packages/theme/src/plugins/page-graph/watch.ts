import type { ViteDevServer } from 'vite'
import type { SiteConfig } from 'vitepress'
import type { Graph } from './graph.ts'
import { SITE_DATA_EVENT, TREE_MODULE, type SiteDataPayload } from './types.ts'

/** VitePress's virtual module of the site data. */
const SITE_DATA_MODULE = '/@siteData'

/** Changes within this interval, such as a branch checkout, cause a single rebuild. */
const DEBOUNCE_MS = 150

export interface Rebuild {
  graph: Graph
  /** Source paths of the pages by canonical URL. */
  files: Map<string, string>
  data: SiteDataPayload
}

export interface WatcherOptions {
  site: SiteConfig
  /** Rebuilds the graph from the current pages and applies it to the plugin state. */
  rebuild: () => Promise<Rebuild>
}

function pageDigests(graph: Graph) {
  const digests = new Map<string, string>()
  for (const url of graph.urls) {
    digests.set(url, JSON.stringify([graph.outlinks[url], graph.external[url], graph.backlinks[url]]))
  }
  return digests
}

/**
 * Keeps the sidebar, navigation, page tree and links of a dev server in sync with the pages.
 * - Site data (sidebar, navigation, page tree) is sent through an HMR event that the theme
 *   applies in place, and VitePress's site data module is invalidated for later loads.
 * - Pages whose links or backlinks change are re-transformed, so that VitePress sends
 *   their new page data.
 */
export function createWatcher({ site, rebuild }: WatcherOptions) {
  let server: ViteDevServer | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  let again = false
  let siteDigest = ''
  let digests = new Map<string, string>()

  function invalidate(id: string) {
    for (const env of Object.values(server!.environments)) {
      const mod = env.moduleGraph.getModuleById(id)
      if (mod) env.moduleGraph.invalidateModule(mod)
    }
  }

  async function update() {
    const { graph, files, data } = await rebuild()
    const nextDigest = JSON.stringify(data)
    if (nextDigest !== siteDigest) {
      siteDigest = nextDigest
      // VitePress serves `site` as the site data module, so later loads see the new value.
      site.site.themeConfig.sidebar = data.sidebar
      site.site.themeConfig.nav = data.nav
      invalidate(SITE_DATA_MODULE)
      invalidate('\0' + TREE_MODULE)
      server!.environments.client.hot.send({ type: 'custom', event: SITE_DATA_EVENT, data })
      site.logger.info('page graph: sidebar and navigation updated', { timestamp: true })
    }

    const next = pageDigests(graph)
    const changed = [...next].filter(([url, digest]) => digests.get(url) !== digest).map(([url]) => url)
    digests = next
    if (!changed.length) return
    // The source of a page whose backlinks change is unchanged, so VitePress's render cache
    // would return the old page data; `__dirty` makes VitePress renew its cache timestamp.
    ;(site as SiteConfig & { __dirty?: boolean }).__dirty = true
    const client = server!.environments.client
    const reloads: Promise<void>[] = []
    for (const url of changed) {
      const file = files.get(url)
      const mod = file && client.moduleGraph.getModuleById(`${site.srcDir}/${file}`)
      // Pages not loaded yet are transformed with the new graph on their first request.
      if (mod) reloads.push(client.reloadModule(mod))
    }
    await Promise.all(reloads)
    if (reloads.length) site.logger.info(`page graph: links updated on ${reloads.length} page(s)`, { timestamp: true })
  }

  async function run() {
    if (running) {
      again = true
      return
    }
    running = true
    try {
      do {
        again = false
        await update()
      } while (again)
    } catch (error) {
      site.logger.error(`page graph: rebuild failed\n${error}`)
    } finally {
      running = false
    }
  }

  return {
    /** Records the initial state, against which the first change is compared. */
    seed(graph: Graph, data: SiteDataPayload) {
      siteDigest = JSON.stringify(data)
      digests = pageDigests(graph)
    },
    setServer(value: ViteDevServer) {
      server = value
    },
    schedule() {
      if (!server) return
      clearTimeout(timer)
      timer = setTimeout(() => void run(), DEBOUNCE_MS)
    },
  }
}
