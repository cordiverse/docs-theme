import type { TreeNode } from './types.ts'

export interface Crumb {
  title: string
  /** Link of the item; absent for a page outside the tree that does not exist. */
  link?: string
}

const escapeLabel = (text: string) => text.replace(/[\\[\]]/g, '\\$&')

/** Renders breadcrumbs as Markdown: linked crumbs as links, separated by ` > `. */
export function renderCrumbs(crumbs: Crumb[]) {
  return crumbs.map(crumb => crumb.link ? `[${escapeLabel(crumb.title)}](${crumb.link})` : escapeLabel(crumb.title)).join(' > ')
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

/** The page and the section that a breadcrumb refers to. */
export interface BreadcrumbTarget {
  /** Canonical URL of the page. */
  url: string
  /** The fragment of the link, without `#`, if any. */
  hash?: string
  /** The title of the page; absent while the page graph is being built. */
  title?: string
  /** The text of the heading of the fragment, if the page has the heading. */
  section?: string
  /** The page does not exist. */
  dead?: boolean
}

/**
 * The crumbs of a target, as the component shows them:
 * - the breadcrumbs of the page in the tree; the title of a page outside the tree, linked unless
 *   the page does not exist;
 * - with a fragment, the heading of the fragment as the last crumb; without the heading, the
 *   last crumb links to the fragment instead.
 */
export function targetCrumbs(target: BreadcrumbTarget, crumbs: Crumb[] = []): Crumb[] {
  const title = target.title ?? target.url
  const page = crumbs.length ? crumbs : [target.dead ? { title } : { title, link: target.url }]
  const last = page.at(-1)!
  if (!target.hash || !last.link) return page
  const link = `${last.link}#${target.hash}`
  return target.section ? [...page, { title: target.section, link }] : [...page.slice(0, -1), { ...last, link }]
}
