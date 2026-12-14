import { existsSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadLayout, SRC_DIR, type SiteLayout } from '@cordisjs/docs-cli'
import container from 'markdown-it-container'
import { defineConfig, type Plugin, type SiteConfig } from 'vitepress'
import { slugify } from './plugins/api-docs/anchor.ts'
import { createApiDocs } from './plugins/api-docs/index.ts'
import { breadcrumbs } from './plugins/breadcrumbs/index.ts'
import { docLinks } from './plugins/doc-links/index.ts'
import { openInVSCode } from './plugins/open-in-vscode/index.ts'
import { createPageGraph } from './plugins/page-graph/index.ts'
import { canonicalize, fileToUrl } from './plugins/page-graph/url.ts'
import { pageMarkdown } from './plugins/page-markdown/index.ts'
import { pageMenu } from './plugins/page-markdown/menu.ts'
import { audienceTags } from './plugins/page-markdown/tags.ts'
import { seeContainer, seeReferences } from './plugins/see/index.ts'
import { SourcePipeline } from './plugins/source-transforms/index.ts'
import { themeOverride } from './plugins/theme-override/index.ts'
import { createTwoslash } from './plugins/twoslash/index.ts'

const PACKAGE_NAME = '@cordisjs/docs-theme'

/** Real path of the package root. */
const PACKAGE_ROOT = realpathSync(fileURLToPath(new URL('../', import.meta.url)))

/**
 * Reports the configuration errors of the layout (build: fails; dev: logs) and reloads the
 * config when `site.yaml` or a `docs.yaml` changes.
 */
function layoutConfig(root: string, layout: SiteLayout): Plugin {
  return {
    name: 'cordis:layout',
    configResolved(config) {
      const site = (config as typeof config & { vitepress?: SiteConfig }).vitepress
      if (!site) return
      for (const file of layout.deps) {
        if (!site.configDeps.includes(file)) site.configDeps.push(file)
      }
      for (const warning of layout.warnings) site.logger.warn(warning)
      if (!layout.errors.length) return
      if (config.command === 'build') throw new Error(layout.errors.join('\n'))
      site.logger.error(layout.errors.join('\n'))
    },
  }
}

/** Creates the VitePress config of a site root containing `site.yaml` and `docs/`. */
export function defineSite(root: string) {
  const srcDir = resolve(root, SRC_DIR)
  // Reads site.yaml and synchronizes the mount points before VitePress lists the pages.
  const layout = loadLayout(root)
  const { sources, mounts } = layout

  // Source transforms shared by the HTML pages and the Markdown output, see `Stage`.
  const pipeline = new SourcePipeline({ srcDir })
  // References to pages at the public URL of the site are labeled with the titles of the pages,
  // or with the headings of their hashes, which VitePress slugifies like the heading ids.
  const files = new WeakMap<object, Map<string, string>>()
  const pageTitle = (path: string, hash?: string) => {
    const graph = pageGraph.current()
    if (!graph) return
    let byUrl = files.get(graph)
    if (!byUrl) files.set(graph, byUrl = new Map([...graph.titles.keys()].map(file => [fileToUrl(file), file])))
    const file = byUrl.get(canonicalize(path))
    if (!file) return
    if (hash === undefined) return graph.titles.get(file)
    let id = hash
    try {
      id = decodeURIComponent(hash)
    } catch {}
    return graph.headings.get(file)?.get(slugify(id))
  }
  const apiDocs = createApiDocs({ srcDir, sources, mounts, publicUrl: layout.publicUrl, pageTitle })
  pipeline.register(apiDocs.transform)
  pipeline.register(docLinks({ srcDir, mounts }))
  pipeline.register(audienceTags())
  pipeline.register(seeReferences())
  pipeline.register(breadcrumbs(() => pageGraph.current()))

  const pageGraph = createPageGraph({ root, sources, layout })

  // Renders `twoslash` fences from the precomputed results of their source.
  const twoslash = createTwoslash({ srcDir, sources, mounts })

  // Vite only serves files under the allowed directories, which are compared by real path;
  // the client theme is served from this package, which may be linked from elsewhere.
  const allow = [root, PACKAGE_ROOT, ...sources.filter(source => existsSync(source.dir)).map(source => realpathSync(source.dir))]

  return defineConfig({
    title: 'Cordis',
    description: 'Meta-framework for spatiotemporal composability',
    lang: 'en-US',
    srcDir: SRC_DIR,
    cleanUrls: true,
    // Dead internal links are marked in the pages and reported by the page graph.
    ignoreDeadLinks: true,
    transformPageData(pageData) {
      pageGraph.transformPageData(pageData)
      pageData.source = mounts.repositoryFile(pageData.filePath)
    },

    markdown: {
      // Keeps the anchors of API entries, which contain `.`, `_` and `$`, in the fragments of links.
      anchor: { slugify },
      // A breadcrumb on a line of its own stays inline, like a link, rather than a block.
      component: { inlineTags: ['Breadcrumb'] },
      // Twoslash: the transformer renders the result that `twoslash.markdown` selects.
      codeTransformers: [twoslash.transformer],
      config(md) {
        // `::: footnote` is a container without a title or icon, unlike the built-in custom blocks.
        md.use(container, 'footnote')
        seeContainer(md)
        pipeline.markdown(md)
        // After the pipeline, so that fences are hashed with their transformed content.
        twoslash.markdown(md)
        pageGraph.markdown(md)
        pageMenu(md)
      },
    },

    vite: {
      plugins: [
        themeOverride(),
        layoutConfig(root, layout),
        openInVSCode(srcDir, sources),
        // Loads the API catalogs and the directive index, which the page graph's parsing uses.
        apiDocs.plugin(),
        pageGraph.plugin(),
        twoslash.plugin(),
        pageMarkdown({ pipeline, graph: pageGraph.current }),
      ],
      resolve: {
        // Keep module IDs of mounted pages under docs/, so that their URLs are derived from
        // the mount points rather than from the real paths of the linked checkouts.
        preserveSymlinks: true,
      },
      // The client theme ships as source (Vue components and TypeScript), which Vite transforms
      // like project files rather than prebundling or externalizing it.
      optimizeDeps: {
        exclude: [PACKAGE_NAME],
      },
      ssr: {
        noExternal: [PACKAGE_NAME],
      },
      server: {
        fs: { allow },
      },
    },

    themeConfig: {
      // The sidebar and navigation are generated from site.yaml by the page graph.
      socialLinks: [
        { icon: 'github', link: 'https://github.com/cordiverse/cordis' },
      ],
      outline: [2, 3],
      search: {
        provider: 'local',
      },
    },
  })
}
