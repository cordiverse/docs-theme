import { SRC_DIR } from '@cordisjs/docs-cli'
import { slugify } from '../api-docs/anchor.ts'
import { escapeHtml, findDestinations } from '../doc-links/destinations.ts'
import { indexCrumbs, renderCrumbs, targetCrumbs, type BreadcrumbTarget, type Crumb } from '../page-graph/crumbs.ts'
import type { Graph } from '../page-graph/graph.ts'
import { fileToUrl, resolveLink } from '../page-graph/url.ts'
import { Stage, type SourceTransform } from '../source-transforms/index.ts'

/** An opening tag of the breadcrumb component, including a self-closing one. */
const TAG = /<Breadcrumb\b(?:[^>"']|"[^"]*"|'[^']*')*>/

const indexes = new WeakMap<Graph, { files: Map<string, string>; crumbs: Map<string, Crumb[]> }>()

function indexOf(graph: Graph) {
  let index = indexes.get(graph)
  if (!index) {
    const files = new Map([...graph.titles.keys()].map(file => [fileToUrl(file), file]))
    indexes.set(graph, index = { files, crumbs: indexCrumbs(graph.tree) })
  }
  return index
}

/**
 * Resolves the destination of a breadcrumb on a page (path relative to `srcDir`) into its
 * target; `undefined` for a destination that is not a page, such as an external link.
 */
export function resolveTarget(href: string, file: string, graph?: Graph): BreadcrumbTarget | undefined {
  const url = resolveLink(href, file)
  if (!url) return
  const hash = href.match(/#(.+)$/)?.[1]
  const target: BreadcrumbTarget = hash ? { url, hash } : { url }
  if (!graph) return target
  const page = indexOf(graph).files.get(url)
  if (!page) return { ...target, title: url.split('/').pop() || url, dead: true }
  target.title = graph.titles.get(page)
  if (hash) {
    let id = hash
    try {
      id = decodeURIComponent(hash)
    } catch {}
    const section = graph.headings.get(page)?.get(slugify(id))
    if (section) target.section = section
  }
  return target
}

/** The component of a target, with the attributes of {@link BreadcrumbTarget}. */
function renderComponent(target: BreadcrumbTarget) {
  const attrs: [string, string | undefined][] = [
    ['url', target.url + (target.hash ? '#' + target.hash : '')],
    ['title', target.title],
    ['section', target.section],
  ]
  const text = attrs.filter(([, value]) => value !== undefined).map(([name, value]) => ` ${name}="${escapeHtml(value!)}"`).join('')
  return `<Breadcrumb${text}${target.dead ? ' dead' : ''} />`
}

/** The values of the `url` attributes of the breadcrumb components in HTML, as written. */
export function breadcrumbUrls(html: string) {
  return [...html.matchAll(new RegExp(TAG, 'g'))].flatMap(tag => {
    const value = tag[0].match(/\surl\s*=\s*(?:"([^"]*)"|'([^']*)')/)
    return value ? [value[1] ?? value[2]] : []
  })
}

/**
 * The source transform of breadcrumbs, in the `Components` stage. A breadcrumb is written as
 * `<Breadcrumb href="<link>" />`, whose link takes the forms of other links, such as a relative
 * path or a `doc:` link, and may have a fragment. By target:
 * - `html`: the tag becomes the component with the attributes of its target (see
 *   {@link BreadcrumbTarget}), such as `<Breadcrumb url="/guide/fiber#tasks" title="Fiber"
 *   section="Tasks" />`;
 * - `markdown`: the tag becomes the crumbs of its target as Markdown links (see
 *   {@link targetCrumbs}).
 *
 * @param graph - returns the page graph, if built
 * @throws an error listing the breadcrumbs whose links are not pages
 */
export function breadcrumbs(graph: () => Graph | undefined): SourceTransform {
  return {
    name: 'breadcrumbs',
    stage: Stage.Components,
    transform(source, { file, target }) {
      if (!source.includes('<Breadcrumb')) return source
      const current = graph()
      const edits: { start: number; end: number; text: string }[] = []
      const errors: string[] = []
      for (const destination of findDestinations(source)) {
        const { href, start, line, html } = destination
        if (!html || start === undefined) continue
        const open = source.lastIndexOf('<', start)
        const tag = source.slice(open).match(TAG)
        if (tag?.index !== 0 || !/\shref\s*=\s*["']?$/.test(source.slice(open, start))) continue
        const resolved = resolveTarget(href, file, current)
        if (!resolved) {
          errors.push(`${SRC_DIR}/${file}:${line}: breadcrumb "${href}" does not link to a page`)
          continue
        }
        const text = target === 'html'
          ? renderComponent(resolved)
          : renderCrumbs(targetCrumbs(resolved, current && indexOf(current).crumbs.get(resolved.url)))
        edits.push({ start: open, end: open + tag[0].length, text })
      }
      if (errors.length) throw new Error(errors.join('\n'))
      for (const { start, end, text } of edits.sort((a, b) => b.start - a.start)) {
        source = source.slice(0, start) + text + source.slice(end)
      }
      return source
    },
  }
}
