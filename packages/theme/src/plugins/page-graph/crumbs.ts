import type { TreeNode } from './types.ts'

export interface Crumb {
  title: string
  /** Link of the item; absent for a page outside the tree that does not exist. */
  link?: string
}

/**
 * Returns the breadcrumbs of every page in the tree, by canonical URL: the linked nodes from a
 * root to the first node of the page.
 * - Nodes without an internal link, such as navigation groups and sidebar groups without a
 *   page, are omitted.
 * - Consecutive nodes of the same page, such as a navigation item and the index page of its
 *   sidebar, count once.
 *
 * Pages outside the tree have no breadcrumbs.
 */
export function indexCrumbs(tree: TreeNode[]) {
  const result = new Map<string, Crumb[]>()
  const visit = (nodes: TreeNode[], path: (Crumb & { url: string })[]) => {
    for (const node of nodes) {
      let next = path
      if (node.url && node.link && path.at(-1)?.url !== node.url) {
        next = [...path, { title: node.title, link: node.link, url: node.url }]
      }
      if (node.url && !result.has(node.url)) result.set(node.url, next.map(({ title, link }) => ({ title, link })))
      visit(node.children, next)
    }
  }
  visit(tree, [])
  return result
}
