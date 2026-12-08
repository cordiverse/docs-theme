import type MarkdownIt from 'markdown-it'
import Token from 'markdown-it/lib/token.mjs'

/**
 * Renders a component after the first h1, wrapping both in a `.doc-title-row` container
 * so that the component stays beside the title.
 */
export function pageMenu(md: MarkdownIt, component = 'PageMenu') {
  const render = md.renderer.render.bind(md.renderer)
  md.renderer.render = (tokens, options, env) => {
    const open = tokens.findIndex(token => token.type === 'heading_open' && token.tag === 'h1')
    const close = tokens.findIndex((token, index) => index > open && token.type === 'heading_close' && token.tag === 'h1')
    if (open < 0 || close < 0) return render(tokens, options, env)
    const html = (content: string) => Object.assign(new Token('html_block', '', 0), { content: content + '\n' })
    // Insert after the heading first, so that the index of the opening token stays valid.
    const result = [...tokens]
    result.splice(close + 1, 0, html(`<${component} />\n</div>`))
    result.splice(open, 0, html('<div class="doc-title-row">'))
    return render(result, options, env)
  }
}
