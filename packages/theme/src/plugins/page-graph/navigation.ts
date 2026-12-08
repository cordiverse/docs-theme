import type { DefaultTheme } from 'vitepress'
import type { LayoutEntry, SidebarLayout } from '@cordisjs/docs-cli'
import type { TreeNode } from './types.ts'
import { fileToUrl, isIndexFile, pageLink } from './url.ts'

/** Returns the title of a page by its path relative to `srcDir`. */
export type TitleOf = (file: string) => string

/** A sidebar item; `items` is present for groups, possibly empty. */
interface Item {
  title: string
  url?: string
  link?: string
  items?: Item[]
}

function pageItem(file: string, titleOf: TitleOf): Item {
  const url = fileToUrl(file)
  return { title: titleOf(file), url, link: pageLink(url, isIndexFile(file)) }
}

function entryItems(entries: LayoutEntry[], titleOf: TitleOf): Item[] {
  return entries.map(entry => {
    switch (entry.kind) {
      case 'page': return pageItem(entry.file, titleOf)
      case 'group': return { title: entry.text, items: entryItems(entry.items, titleOf) }
      case 'link': return { ...pageItem(entry.file, titleOf), items: entryItems(entry.items, titleOf) }
    }
  })
}

function toSidebarItem({ title, link, items }: Item): DefaultTheme.SidebarItem {
  return {
    text: title,
    ...link ? { link } : {},
    // Groups keep `items` even when empty; the default theme merges top-level items without it.
    ...items ? { items: items.map(toSidebarItem) } : {},
  }
}

function toTreeNode({ title, url, link, items }: Item): TreeNode {
  return { title, ...url ? { url, link } : {}, children: (items ?? []).map(toTreeNode) }
}

/**
 * Builds one VitePress sidebar for each sidebar of `site.yaml`, keyed by its URL path.
 * A top-level page becomes a group without items, so that it is rendered as a group title
 * with its own divider; the default theme would otherwise put consecutive top-level pages
 * into one untitled group.
 */
export function buildSidebar(sidebars: SidebarLayout[], titleOf: TitleOf): DefaultTheme.SidebarMulti {
  return Object.fromEntries(sidebars.map(sidebar => [sidebar.key, entryItems(sidebar.entries, titleOf)
    .map(item => toSidebarItem(item.items ? item : { ...item, items: [] }))]))
}

/** Converts navigation items into tree nodes; internal links get canonical URLs. */
export function navNodes(nav: unknown[]): TreeNode[] {
  return nav.map(navNode)
}

function navNode(item: any): TreeNode {
  const link: unknown = item?.link
  const internal = typeof link === 'string' && link.startsWith('/') && !link.startsWith('//')
  return {
    title: typeof item?.text === 'string' ? item.text : '',
    ...internal ? { url: fileToUrl(link.slice(1)), link } : {},
    children: Array.isArray(item?.items) ? item.items.map(navNode) : [],
  }
}

function* walk(nodes: TreeNode[]): Generator<TreeNode> {
  for (const node of nodes) {
    yield node
    yield* walk(node.children)
  }
}

/**
 * Builds the page tree from the top navigation and the sidebars. The items of each sidebar
 * become the children of the first navigation item linking to the sidebar key; a sidebar
 * without such an item contributes its items as roots.
 */
export function buildTree(nav: unknown[], sidebars: SidebarLayout[], titleOf: TitleOf): TreeNode[] {
  const roots = navNodes(nav)
  for (const sidebar of sidebars) {
    const children = entryItems(sidebar.entries, titleOf).map(toTreeNode)
    const url = fileToUrl(sidebar.key.slice(1))
    const parent = [...walk(roots)].find(node => node.url === url)
    if (parent) parent.children.push(...children)
    else roots.push(...children)
  }
  return roots
}
