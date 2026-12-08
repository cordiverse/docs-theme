import type MarkdownIt from 'markdown-it'
import { pageFile } from '../source-transforms/page-file.ts'
import { fileToUrl, resolveLink } from './url.ts'

export interface DeadLinkContext {
  srcDir: string
  /** Canonical URLs of all pages; read at render time, so it may be updated in place. */
  urls: ReadonlySet<string>
}

/** Marks internal links to missing pages with the `dead-link` class and a title. */
export function deadLinks(md: MarkdownIt, ctx: DeadLinkContext) {
  const render = md.renderer.rules.link_open
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    // Runs before the VitePress rule, which rewrites the destination into a URL.
    const token = tokens[idx]
    const href = token.attrGet('href')
    const file = pageFile(env, ctx.srcDir)
    if (href && file && token.attrGet('class') !== 'header-anchor') {
      const url = resolveLink(href, file)
      if (url && url !== fileToUrl(file) && !ctx.urls.has(url)) {
        token.attrJoin('class', 'dead-link')
        token.attrSet('title', `Page not found: ${url}`)
      }
    }
    return render ? render(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options)
  }
}
