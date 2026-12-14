import { SRC_DIR } from '@cordisjs/docs-cli'
import MarkdownIt from 'markdown-it'
import type Token from 'markdown-it/lib/token.mjs'
import container from 'markdown-it-container'
import { escapeHtml } from '../doc-links/destinations.ts'
import { Stage, type SourceTransform } from '../source-transforms/index.ts'

const md = new MarkdownIt({ html: true }).use(container, 'see')

/** A destination of a page: a `doc:` link, or a path without a scheme to a page or a directory. */
function isPageLink(href: string) {
  if (/^doc:/i.test(href)) return true
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || /^(#|\/\/)/.test(href)) return false
  const last = href.split(/[?#]/)[0].split('/').pop()!
  return !/\.[^.]+$/.test(last) || /\.(md|html)$/.test(last)
}

/** The destination of an inline token that consists of one link to a page, if any. */
function pageLink(inline: Token) {
  const children = (inline.children ?? []).filter(child => child.type !== 'text' || child.content.trim())
  if (children[0]?.type !== 'link_open' || children.at(-1)?.type !== 'link_close') return
  if (children.filter(child => child.type === 'link_open').length > 1) return
  const href = children[0].attrGet('href')
  return href && isPageLink(href) ? href : undefined
}

/**
 * The inline tokens of the references of a `see` container: the inline token of its paragraph,
 * or those of the items of its unordered list; `undefined` for other content.
 */
function references(body: Token[]): Token[] | undefined {
  const paragraph = (tokens: Token[]) => tokens.length === 3
    && tokens[0].type === 'paragraph_open' && tokens[1].type === 'inline' && tokens[2].type === 'paragraph_close'
  if (paragraph(body)) return [body[1]]
  if (body[0]?.type !== 'bullet_list_open' || body.at(-1)?.type !== 'bullet_list_close') return
  const result: Token[] = []
  for (let i = 1; i < body.length - 1; i++) {
    if (body[i].type !== 'list_item_open') return
    const close = body.findIndex((token, j) => j > i && token.type === 'list_item_close' && token.level === body[i].level)
    const item = body.slice(i + 1, close)
    if (!paragraph(item)) return
    result.push(item[1])
    i = close
  }
  return result
}

/**
 * The source transform of `see` containers, in the `Containers` stage. A container holds
 * references, either as one paragraph or as an unordered list with one reference per item:
 *
 * ```md
 * ::: see
 * - [Fiber](./fiber.md#tasks)
 * - [`Context.inject`](api:cordis:Context#inject)
 * :::
 * ```
 *
 * A reference that consists of one link to a page (see {@link isPageLink}), on a line of its
 * own, becomes the breadcrumb of the page (see `breadcrumbs`); other references are kept.
 *
 * @throws an error listing the containers with a title or with other content
 */
export function seeReferences(): SourceTransform {
  return {
    name: 'see',
    stage: Stage.Containers,
    transform(source, { file }) {
      if (!/^\s*:{3,}\s*see\b/m.test(source)) return source
      // Blanks the frontmatter without shifting line numbers.
      const masked = source.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, fm => fm.replace(/[^\r\n]/g, ' '))
      const tokens = md.parse(masked, {})
      const lines = source.split('\n')
      const errors: string[] = []
      for (let i = 0; i < tokens.length; i++) {
        const open = tokens[i]
        if (open.type !== 'container_see_open') continue
        const close = tokens.findIndex((token, j) => j > i && token.type === 'container_see_close' && token.level === open.level)
        const line = open.map![0] + 1
        const fail = (message: string) => errors.push(`${SRC_DIR}/${file}:${line}: ${message}`)
        if (open.info.trim() !== 'see') fail('a "::: see" container has no title')
        const items = references(tokens.slice(i + 1, close))
        if (!items) fail('a "::: see" container contains one paragraph or one unordered list')
        for (const inline of items ?? []) {
          const href = pageLink(inline)
          if (!href || !inline.map || inline.content.includes('\n')) continue
          const index = inline.map[0]
          lines[index] = lines[index].replace(inline.content, () => `<Breadcrumb href="${escapeHtml(href)}" />`)
        }
        i = close
      }
      if (errors.length) throw new Error(errors.join('\n'))
      return lines.join('\n')
    },
  }
}

/**
 * Renders `see` containers: the label `See`, followed on the same line by the reference of a
 * paragraph, or above the list of references.
 */
export function seeContainer(md: MarkdownIt) {
  md.use(container, 'see', {
    render(tokens: Token[], idx: number) {
      if (tokens[idx].nesting < 0) return '</div>\n'
      // A reference of one breadcrumb may be parsed as an HTML block rather than a paragraph.
      const layout = tokens[idx + 1]?.type === 'bullet_list_open' ? 'list' : 'inline'
      return `<div class="custom-block see see-${layout}"><div class="see-label">See</div>\n`
    },
  })
}
