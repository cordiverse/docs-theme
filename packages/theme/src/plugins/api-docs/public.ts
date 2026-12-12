import { findDestinations } from '../doc-links/destinations.ts'

/** Escapes the characters of a link label that Markdown would interpret. */
function escapeLabel(text: string) {
  return text.replace(/[\\`*_[\]<>&|~{}]/g, '\\$&')
}

/**
 * Rewrites the links of Markdown text to pages of the site at its public URL, such as
 * `https://cordis.dev/guide/cordis/essentials/effects` for `https://cordis.dev`, into links to
 * the site paths, such as `/guide/cordis/essentials/effects`, keeping their query and hash:
 * - the destination of a link with a label is replaced by the site path;
 * - an autolink `<url>` becomes a link to the site path, labeled with the title of the page
 *   (`title`) or with the site path when the title is unknown.
 *
 * Destinations in code and destinations that cannot be located in the text are kept.
 *
 * @param publicUrl - the URL at which the site is published, without a trailing slash
 * @param title - the title of the page at a site path without query and hash, if any
 */
export function internalizeLinks(text: string, publicUrl: string, title?: (path: string) => string | undefined) {
  const edits: { start: number; end: number; text: string }[] = []
  for (const { href, start, end, html, automatic } of findDestinations(text)) {
    if (start === undefined || end === undefined || html) continue
    if (!href.startsWith(publicUrl) || !/^(?:[/?#]|$)/.test(href.slice(publicUrl.length))) continue
    const rest = href.slice(publicUrl.length)
    const link = rest.startsWith('/') ? rest : '/' + rest
    const path = link.replace(/[?#].*$/, '')
    edits.push({ start, end, text: automatic ? `[${escapeLabel(title?.(path) ?? path)}](<${link}>)` : link })
  }
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    text = text.slice(0, edit.start) + edit.text + text.slice(edit.end)
  }
  return text
}
