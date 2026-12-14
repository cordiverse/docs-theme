import type MarkdownIt from 'markdown-it'
import type Token from 'markdown-it/lib/token.mjs'
import { breadcrumbUrls } from '../breadcrumbs/index.ts'
import type { ParsedPage, RawLink } from './graph.ts'

function textOf(tokens: Token[]) {
  return tokens
    .filter(token => token.type === 'text' || token.type === 'code_inline')
    .map(token => token.content)
    .join('')
    .trim()
}

function stringField(value: unknown) {
  return typeof value === 'string' && value ? value : undefined
}

/**
 * Parses a page with the site's Markdown renderer, so that the title and links match the
 * rendered page, including expanded `doc:` links.
 *
 * @param file - page path relative to `srcDir`
 */
export function parsePage(md: MarkdownIt, source: string, file: string, srcDir: string): ParsedPage {
  // The same environment fields as VitePress, which the source transforms rely on.
  const env: Record<string, any> = { path: `${srcDir}/${file}`, relativePath: file, realPath: `${srcDir}/${file}` }
  const tokens = md.parse(source, env)
  // The frontmatter plugin parses only the content after the frontmatter. Expanding links
  // preserves the number of lines, so the content spans the last lines of the source.
  const content: unknown = env.content
  const offset = typeof content === 'string' ? source.split('\n').length - content.split('\n').length : 0

  let h1 = ''
  const headings = new Map<string, string>()
  const links: RawLink[] = []
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (!h1 && token.type === 'heading_open' && token.tag === 'h1') {
      h1 = textOf(tokens[i + 1]?.children ?? [])
    } else if (token.type === 'heading_open' && token.tag !== 'h1') {
      const id = token.attrGet('id')
      if (id && !headings.has(id)) headings.set(id, textOf(tokens[i + 1]?.children ?? []))
    }
    const line = token.map ? token.map[0] + 1 + offset : undefined
    // Breadcrumbs link to their pages like links (see `breadcrumbs`).
    const component = (html: string) => {
      for (const url of breadcrumbUrls(html)) links.push({ href: md.utils.unescapeAll(url), line })
    }
    if (token.type === 'html_block') component(token.content)
    if (token.type !== 'inline' || !token.children) continue
    const children = token.children
    for (let j = 0; j < children.length; j++) {
      if (children[j].type === 'html_inline') component(children[j].content)
      if (children[j].type !== 'link_open') continue
      const href = children[j].attrGet('href')
      if (!href || href.startsWith('#')) continue
      let end = j + 1
      while (end < children.length && children[end].type !== 'link_close') end++
      links.push({ href, text: textOf(children.slice(j + 1, end)) || undefined, line })
    }
  }

  const frontmatter: Record<string, unknown> = env.frontmatter ?? {}
  return {
    file,
    h1,
    sidebarTitle: stringField(frontmatter.sidebarTitle),
    description: stringField(frontmatter.description),
    links,
    headings,
  }
}
