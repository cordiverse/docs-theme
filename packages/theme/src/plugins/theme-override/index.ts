import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vitepress'

/** The package of the client theme. */
const PACKAGE_NAME = '@cordisjs/docs-theme'

/**
 * A file of the client theme, as a bare specifier. Resolving it from a module of the site's
 * VitePress keeps it under the site's `node_modules`, so that its own imports (Vue, VitePress)
 * resolve to the site's instances even when this package is linked from elsewhere.
 */
const themeSpecifier = (path: string) => `${PACKAGE_NAME}/client/${path}`

/** A file of the client theme, by real path. */
const themeFile = (path: string) => realpathSync(fileURLToPath(new URL(`../../../client/${path}`, import.meta.url)))

/** Real path of a module id; ids keep symbolic links with `resolve.preserveSymlinks`. */
function realPath(id: string) {
  try {
    return realpathSync(id)
  } catch {
    return id
  }
}

/** Theme files that import internal modules of the VitePress client, by real path. */
const deepImporters = new Set(['components/sidebar.vue', 'components/navbar-search.vue', 'composables/site-data-hmr.ts'].map(themeFile))

/** Internal directories whose modules must be the instances that VitePress itself loads. */
const SHARED_PREFIXES = [
  'vitepress/dist/client/theme-default/',
  'vitepress/dist/client/app/',
]

/** A source transform of a default-theme module, which fails when its insertion point is missing. */
interface Patch {
  /** Suffix of the module path. */
  file: string
  apply: (code: string, id: string) => string
}

export const patches: Patch[] = [
  {
    // Scrolls the outline container to its active item (see `useActiveItemScroll`).
    file: '/theme-default/components/VPDocAsideOutline.vue',
    apply(code, id) {
      const anchor = 'useActiveAnchor(container, marker)'
      if (!code.includes(anchor)) throw new Error(`Outline scroll insertion point missing: ${id}`)
      return code
        .replace(/(<script\b[^>]*>)/, `$1\nimport { useActiveItemScroll } from ${JSON.stringify(themeSpecifier('composables/active-item-scroll.ts'))}\n`)
        .replace(anchor, `${anchor}\nuseActiveItemScroll(() => container.value?.closest('.aside-container'), '.outline-link.active')`)
    },
  },
  {
    // Since alpha.20 the default theme scrolls the active outline link into view, which also
    // scrolls the document; the outline container is scrolled by the patch above instead.
    file: '/theme-default/composables/outline.js',
    apply(code, id) {
      const call = /\n[ \t]*activeLink\.scrollIntoView\(\{[^}]*\}\);/
      if (!call.test(code)) throw new Error(`Outline active link scroll missing: ${id}`)
      return code.replace(call, '')
    },
  },
]

/**
 * Adapts the default theme:
 * - replaces the sidebar, which the default layout imports directly without a slot;
 * - replaces the navbar search with a container that also holds the outline menu;
 * - patches the outline to scroll only its own container.
 */
export function themeOverride(): Plugin {
  return {
    // Vite caches transformed dependencies by plugin name; change the suffix with the patches.
    name: 'cordis:theme-override:v1',
    enforce: 'pre',
    transform(code, id) {
      // Sub-requests of @vitejs/plugin-vue (`?vue&type=style`, ...) are not patched.
      if (id.includes('?vue&type=')) return
      const file = id.split('?')[0]
      const patch = patches.find(patch => file.endsWith(patch.file))
      if (patch) return { code: patch.apply(code, id), map: null }
    },
    async resolveId(source, importer) {
      // Importers of @vitejs/plugin-vue carry a `?vue&type=script` suffix.
      const from = importer && realPath(importer.split('?')[0])
      if (!from) return

      if (source === './components/VPSidebar.vue' && from.endsWith('/theme-default/Layout.vue')) {
        return this.resolve(themeSpecifier('components/sidebar.vue'), importer, { skipSelf: true })
      }

      // The outline menu shares a flex container with the search button.
      if (source === './VPNavBarSearch.vue' && from.endsWith('/theme-default/components/VPNavBar.vue')) {
        return this.resolve(themeSpecifier('components/navbar-search.vue'), importer, { skipSelf: true })
      }

      // With `resolve.preserveSymlinks`, a bare specifier may resolve through a symlinked
      // `node_modules/vitepress`, while VitePress loads its client by real path. The same file
      // would then be two module instances with separate state, such as the sidebar and site
      // data refs, so deep imports are resolved to real paths.
      if (deepImporters.has(from) && SHARED_PREFIXES.some(prefix => source.startsWith(prefix))) {
        const resolved = await this.resolve(source, importer, { skipSelf: true })
        if (!resolved || resolved.external) return resolved
        const at = resolved.id.indexOf('?')
        const file = at < 0 ? resolved.id : resolved.id.slice(0, at)
        const query = at < 0 ? '' : resolved.id.slice(at)
        try {
          return { ...resolved, id: realpathSync(file) + query }
        } catch {
          return resolved
        }
      }
    },
  }
}
