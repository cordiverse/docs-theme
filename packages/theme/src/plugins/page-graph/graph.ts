import type { SidebarLayout } from '@cordisjs/docs-cli'
import { buildTree } from './navigation.ts'
import { compareOrder, pageTitle, walkTree, type PageInfo } from './tree.ts'
import type { PageRef, TreeNode } from './types.ts'
import { fileToUrl, resolveLink } from './url.ts'

/** A link of a page, as produced by the Markdown parser. */
export interface RawLink {
  href: string
  /** Text content of the link. */
  text?: string
  /** 1-based source line. */
  line?: number
}

export interface ParsedPage extends PageInfo {
  links: RawLink[]
  /** The text of the headings below the title, by id. */
  headings?: Map<string, string>
}

/** An internal link whose target page does not exist. */
export interface DeadLink {
  file: string
  line?: number
  href: string
  url: string
}

export interface Graph {
  tree: TreeNode[]
  /** Canonical URLs of all pages. */
  urls: Set<string>
  /** Titles of all pages by path relative to `srcDir`. */
  titles: Map<string, string>
  /** The text of the headings below the title of each page, by id, by path relative to `srcDir`. */
  headings: Map<string, Map<string, string>>
  /** Internal links of each page, in tree order; dead links come last. */
  outlinks: Record<string, PageRef[]>
  /** External links of each page, by title. */
  external: Record<string, PageRef[]>
  /** Pages linking to each page, in tree order. */
  backlinks: Record<string, PageRef[]>
  dead: DeadLink[]
}

/** The navigation and sidebars from which the page tree is built. */
export interface GraphLayout {
  nav: unknown[]
  sidebars: SidebarLayout[]
}

const isExternal = (href: string) => /^(https?:)?\/\//i.test(href.trim())

/** Builds the page tree and the link graph. */
export function buildGraph(pages: ParsedPage[], layout: GraphLayout): Graph {
  const titles = new Map(pages.map(page => [page.file, pageTitle(page)]))
  const byUrl = new Map(pages.map(page => [fileToUrl(page.file), titles.get(page.file)!]))
  const titleOf = (file: string) => titles.get(file) ?? pageTitle({ file, h1: '' })
  const tree = buildTree(layout.nav, layout.sidebars, titleOf)
  const urls = new Set(byUrl.keys())
  const position = new Map<string, number>()
  for (const node of walkTree(tree)) if (node.url && !position.has(node.url)) position.set(node.url, position.size)
  const byTreeOrder = (a: PageRef, b: PageRef) =>
    compareOrder(position.get(a.url) ?? Infinity, position.get(b.url) ?? Infinity) || a.title.localeCompare(b.title)

  const outlinks: Record<string, PageRef[]> = {}
  const external: Record<string, PageRef[]> = {}
  const backlinks: Record<string, PageRef[]> = {}
  const dead: DeadLink[] = []

  for (const page of pages) {
    const from = fileToUrl(page.file)
    const title = byUrl.get(from)!
    const internal = new Map<string, PageRef>()
    const externalRefs = new Map<string, PageRef>()
    for (const { href, text, line } of page.links) {
      if (isExternal(href)) {
        const url = href.trim()
        if (!externalRefs.has(url)) externalRefs.set(url, { url, title: text || url })
        continue
      }
      const url = resolveLink(href, page.file)
      if (!url || url === from) continue
      if (!urls.has(url)) dead.push({ file: page.file, line, href, url })
      if (internal.has(url)) continue
      if (urls.has(url)) {
        internal.set(url, { url, title: byUrl.get(url)! })
        ;(backlinks[url] ??= []).push({ url: from, title })
      } else {
        internal.set(url, { url, title: url.split('/').pop() || url, dead: true })
      }
    }
    outlinks[from] = [...internal.values()].sort(byTreeOrder)
    external[from] = [...externalRefs.values()].sort((a, b) => a.title.localeCompare(b.title))
  }
  for (const refs of Object.values(backlinks)) refs.sort(byTreeOrder)
  const headings = new Map(pages.map(page => [page.file, page.headings ?? new Map<string, string>()]))
  return { tree, urls, titles, headings, outlinks, external, backlinks, dead }
}
