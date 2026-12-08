import { existsSync } from 'node:fs'
import { posix, resolve } from 'node:path'
import { SITE, SRC_DIR } from '@cordisjs/docs-cli'
import type { MountTable } from '@cordisjs/docs-cli'
import { Stage, type SourceTransform } from '../source-transforms/index.ts'
import { escapeHtml, findDestinations } from './destinations.ts'

export interface LinkContext {
  /** Absolute VitePress source directory. */
  srcDir: string
  mounts: MountTable
  /** Whether a path relative to `srcDir` exists; defaults to the file system. */
  exists?: (file: string) => boolean
}

interface TextEdit { start: number; end: number; text: string }

const SCHEME = /^[a-z][a-z0-9+.-]*:/i

const encodeChar = (ch: string) => '%' + ch.charCodeAt(0).toString(16).toUpperCase()
const encodePath = (path: string) => path.split('/')
  .map(part => encodeURIComponent(part).replace(/[!'()*]/g, encodeChar))
  .join('/')
const encodeSuffix = (suffix: string) => suffix.replace(/[\s<>"'`()\\]/g, ch => encodeURIComponent(ch).replace(/[!'()*]/g, encodeChar))

function decode(path: string) {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/** A destination that VitePress resolves against the directory of the page. */
export function isRelativeLink(href: string) {
  return !!href && !/^[/#?]/.test(href) && !SCHEME.test(href)
}

/** A relative link from a page to a path, both relative to `srcDir`; a trailing slash is kept. */
function relativeLink(fromFile: string, toFile: string) {
  let path = posix.relative(posix.dirname(fromFile), toFile) || '.'
  if (toFile.endsWith('/') && !path.endsWith('/')) path += '/'
  return path.startsWith('.') ? path : './' + path
}

/** A path with an extension other than `.md`, i.e. a file that is not a page. */
const isAsset = (path: string) => /\.[^./]+$/.test(path) && !path.endsWith('.md')

/**
 * Resolves `doc:<source-id>/<path>[?query][#hash]` on a page into a relative link. The path is
 * relative to the content directory of the source, or to `docs/` for `doc:site/`, and is
 * mapped through the mounts.
 */
function resolveDocLink(href: string, file: string, ctx: LinkContext): { link: string } | { error: string } {
  const match = href.match(/^doc:([^/?#]*)\/([^?#]*)(.*)$/is)
  if (!match) return { error: `invalid link "${href}", expected doc:<source-id>/<path>` }
  const parts = match[2].split('/').map(decode)
  if (parts.some(part => !part || part === '.' || part === '..' || /[\x00-\x1f\\]/.test(part))) {
    return { error: `invalid path in "${href}", expected a file path relative to the content directory` }
  }
  if (!/\.[^.]+$/.test(parts.at(-1)!)) {
    return { error: `"${href}" does not name a file, such as doc:${match[1]}/guide/index.md` }
  }
  const target = ctx.mounts.resolve(match[1], parts.join('/'))
  if ('error' in target) return { error: `"${href}": ${target.error}` }
  return { link: encodePath(relativeLink(file, target.file)) + encodeSuffix(match[3]) }
}

/**
 * Resolves a relative link on a page:
 * - on a source page, against the page's location in the source repository; the target is mapped
 *   through the mounts and linked from the page's location in the site;
 * - on a site page, against the page itself.
 *
 * Returns the new link (`undefined` when unchanged) or an error. A missing file other than a
 * page is an error; a missing page is a dead link, which the page graph reports.
 */
function resolveRelativeLink(href: string, file: string, ctx: LinkContext): { link?: string } | { error: string } {
  const [path] = href.split(/[?#]/)
  const suffix = href.slice(path.length)
  const decoded = decode(path)
  const location = ctx.mounts.locate(file)
  let target: string
  if (location) {
    const resolved = posix.normalize(posix.join(posix.dirname(location.path), decoded)) + (decoded.endsWith('/') ? '/' : '')
    if (resolved === '..' || resolved.startsWith('../')) {
      return { error: `relative link "${href}" leaves the content directory of source "${location.mount.source.id}"` }
    }
    const mapped = ctx.mounts.resolve(location.mount.source.id, resolved.replace(/\/+$/, '/'))
    if ('error' in mapped) return { error: `relative link "${href}" refers to ${location.mount.source.id}:${resolved}, but ${mapped.error}` }
    target = mapped.file
  } else {
    target = posix.normalize(posix.join(posix.dirname(file), decoded))
    if (target === '..' || target.startsWith('../')) return { error: `relative link "${href}" leaves ${SRC_DIR}/` }
  }
  const exists = ctx.exists ?? ((path: string) => existsSync(resolve(ctx.srcDir, path)))
  if (isAsset(target) && !exists(target)) return { error: `relative link "${href}" refers to a missing file ${SRC_DIR}/${target}` }
  if (!location) return {}
  const link = encodePath(relativeLink(file, target)) + suffix
  return link === href ? {} : { link }
}

/**
 * Expands `doc:` links of a page into relative links, and maps relative links of source pages
 * from the source repository to the site. Only destination texts are replaced, so code and the
 * remaining Markdown are left untouched.
 *
 * @param file - page path relative to `srcDir`, in POSIX form
 * @throws an error listing every invalid link with its location
 */
export function expandLinks(source: string, file: string, ctx: LinkContext): string {
  const edits: TextEdit[] = []
  const errors: string[] = []
  for (const destination of findDestinations(source)) {
    const { href, start, end } = destination
    const fail = (message: string) => errors.push(`${SRC_DIR}/${file}:${destination.line}: ${message}`)
    const isDoc = /^doc:/i.test(href)
    if (!isDoc && !isRelativeLink(href)) continue
    const result = isDoc ? resolveDocLink(href, file, ctx) : resolveRelativeLink(href, file, ctx)
    if ('error' in result) {
      fail(result.error)
      continue
    }
    if (result.link === undefined) continue
    if (start === undefined || end === undefined) {
      fail(`cannot locate "${href}" in the source`)
      continue
    }
    let text = destination.html ? escapeHtml(result.link) : result.link
    if (destination.automatic) {
      const label = source.slice(start + 1, end - 1).replace(/[\\[\]]/g, '\\$&')
      text = `[${label}](<${text}>)`
    }
    edits.push({ start, end, text })
  }
  if (errors.length) throw new Error(errors.join('\n'))
  for (const { start, end, text } of edits.sort((a, b) => b.start - a.start)) {
    source = source.slice(0, start) + text + source.slice(end)
  }
  return source
}

/** The source transform of {@link expandLinks}, in the `Links` stage. */
export function docLinks(ctx: LinkContext): SourceTransform {
  return {
    name: 'doc-links',
    stage: Stage.Links,
    transform: (source, { file }) => expandLinks(source, file, ctx),
  }
}

/** The `doc:` link of a page, relative to its source's content directory or to `docs/`. */
export function docLink(file: string, mounts: MountTable) {
  const location = mounts.locate(file)
  return location ? `doc:${location.mount.source.id}/${encodePath(location.path)}` : `doc:${SITE}/${encodePath(file)}`
}
