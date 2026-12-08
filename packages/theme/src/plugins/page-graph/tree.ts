import type { TreeNode } from './types.ts'

/** Metadata of a page from its source. */
export interface PageInfo {
  /** Path of the page relative to `srcDir`, such as `guide/cordis/index.md`. */
  file: string
  /** First h1 of the page; empty when the page has none. */
  h1: string
  /** Frontmatter fields. */
  sidebarTitle?: string
  description?: string
}

/** The title of a page in the sidebar and breadcrumbs: `sidebarTitle ?? h1`, or its file name. */
export function pageTitle(page: PageInfo) {
  return page.sidebarTitle || page.h1 || page.file.split('/').filter(name => name !== 'index.md').pop()?.replace(/\.md$/, '') || 'Home'
}

export function compareOrder(a: number, b: number) {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Visits the nodes in depth-first pre-order. */
export function* walkTree(nodes: TreeNode[]): Generator<TreeNode> {
  for (const node of nodes) {
    yield node
    yield* walkTree(node.children)
  }
}
