import type { TreeNode } from './types.ts'

export interface Crumb {
  title: string
  /** Link of the item; absent for groups and items without an internal link. */
  link?: string
}

/**
 * Returns the breadcrumbs of every page in the tree, by canonical URL: the titles of the nodes
 * from a root to the first node of the page, where consecutive nodes of the same page (such as
 * a navigation item and the index page of its sidebar) count once. Pages outside the tree have
 * no breadcrumbs.
 */
export function indexCrumbs(tree: TreeNode[]) {
  const result = new Map<string, Crumb[]>()
  const visit = (nodes: TreeNode[], path: (Crumb & { url?: string })[]) => {
    for (const node of nodes) {
      const crumb = { title: node.title, ...node.link ? { link: node.link } : {}, ...node.url ? { url: node.url } : {} }
      const next = node.url && path.at(-1)?.url === node.url ? path : [...path, crumb]
      if (node.url && !result.has(node.url)) result.set(node.url, next.map(({ title, link }) => ({ title, ...link ? { link } : {} })))
      visit(node.children, next)
    }
  }
  visit(tree, [])
  return result
}
