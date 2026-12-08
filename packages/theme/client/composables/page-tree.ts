import { computed, shallowRef } from 'vue'
import initialTree from 'virtual:cordis/page-tree'
import { indexCrumbs, type Crumb } from '../../src/plugins/page-graph/crumbs.ts'
import { SITE_DATA_EVENT, type SiteDataPayload } from '../../src/plugins/page-graph/types.ts'

/** The page tree, replaced as a whole by dev updates. */
export const pageTree = shallowRef(initialTree)

const crumbs = computed(() => indexCrumbs(pageTree.value))

/** Returns the breadcrumbs of a canonical URL; empty for pages outside the tree. */
export function breadcrumbsOf(url: string): Crumb[] {
  return crumbs.value.get(url) ?? []
}

if (import.meta.hot) {
  import.meta.hot.on(SITE_DATA_EVENT, ({ tree }: SiteDataPayload) => {
    pageTree.value = tree
  })
}
