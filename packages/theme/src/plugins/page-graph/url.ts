// URL helpers shared by the Node.js plugins and the client theme.

/**
 * Normalizes a URL or route into the canonical page URL: query, hash, `.md`/`.html`
 * and a trailing `index` are removed, and so is the trailing slash except for the root.
 */
export function canonicalize(url: string): string {
  let u = url.split('#')[0].split('?')[0]
  u = u.replace(/\.(md|html)$/, '').replace(/(^|\/)index$/, '$1')
  if (u.length > 1) u = u.replace(/\/+$/, '')
  return u || '/'
}

/** Maps a page path relative to `srcDir`, such as `guide/cordis/index.md`, to its canonical URL. */
export function fileToUrl(file: string): string {
  return canonicalize('/' + file)
}

/** The page `index.md` or `<dir>/index.md`. */
export function isIndexFile(file: string) {
  return /(^|\/)index\.md$/.test(file)
}

/** The VitePress link of a page with `cleanUrls`: directory indexes keep a trailing slash. */
export function pageLink(url: string, index?: boolean) {
  return index && url !== '/' ? url + '/' : url
}

/**
 * Resolves a link destination on a page (path relative to `srcDir`) to a canonical page URL.
 * Returns `null` for external links, pure anchors and links to non-page files.
 */
export function resolveLink(href: string, file: string): string | null {
  let target = href.trim()
  if (!target || target.startsWith('#') || target.startsWith('//')) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return null
  target = target.split('#')[0].split('?')[0]
  if (!target) return null
  try {
    target = decodeURI(target)
  } catch {}
  const last = target.split('/').pop()!
  if (/\.[^.]+$/.test(last) && !/\.(md|html)$/.test(last)) return null
  const base = target.startsWith('/') ? [] : ('/' + file).split('/').slice(1, -1)
  const segments = [...base]
  for (const segment of target.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') segments.pop()
    else segments.push(segment)
  }
  return canonicalize('/' + segments.join('/'))
}
