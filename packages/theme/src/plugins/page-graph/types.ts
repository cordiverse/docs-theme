/**
 * A node of the page tree, which follows the top navigation and the sidebars:
 * - a navigation item, with the sidebar of its link as children;
 * - a sidebar group or page.
 */
export interface TreeNode {
  title: string
  /** Canonical URL of the linked page; absent for items without an internal link. */
  url?: string
  /** Link as in the navigation or sidebar, such as `/guide/cordis/` for an index page. */
  link?: string
  children: TreeNode[]
}

/** A link to a page, without hierarchy. */
export interface PageRef {
  url: string
  title: string
  /** The target page does not exist. */
  dead?: boolean
}

/** Payload of the HMR event that carries the regenerated site data. */
export interface SiteDataPayload {
  sidebar: import('vitepress').DefaultTheme.SidebarMulti
  nav: import('vitepress').DefaultTheme.NavItem[]
  tree: TreeNode[]
}

/** Name of the HMR event that carries {@link SiteDataPayload}. */
export const SITE_DATA_EVENT = 'cordis:site-data'

/** ID of the virtual module that exports the page tree. */
export const TREE_MODULE = 'virtual:cordis/page-tree'
