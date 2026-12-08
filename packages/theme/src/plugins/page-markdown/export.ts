import { posix } from 'node:path'
import { load } from 'js-yaml'
import { escapeHtml, findDestinations } from '../doc-links/destinations.ts'
import { indexCrumbs, type Crumb } from '../page-graph/crumbs.ts'
import type { Graph } from '../page-graph/graph.ts'
import type { PageRef, TreeNode } from '../page-graph/types.ts'
import { fileToUrl, resolveLink } from '../page-graph/url.ts'
import type { SourceContext, SourcePipeline } from '../source-transforms/index.ts'
import { collapseBlankLines, FRONTMATTER_RE } from './tags.ts'

/** Returns the output paths of all pages by canonical URL; the output path of a page is its path. */
export function outputPaths(files: Iterable<string>) {
  return new Map([...files].map(file => [fileToUrl(file), file]))
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/')

/**
 * Rewrites links to pages into relative paths of their Markdown output files, keeping the
 * query and hash. Links already relative and ending with `.md`, links to missing pages and
 * links to other files are kept.
 *
 * @param file - path of the page containing the Markdown, relative to `srcDir`
 * @param outputs - output paths of the pages by canonical URL
 */
export function normalizeLinks(markdown: string, file: string, outputs: Map<string, string>) {
  const edits: { start: number; end: number; text: string }[] = []
  for (const { href, start, end, html } of findDestinations(markdown)) {
    if (start === undefined || end === undefined) continue
    const url = resolveLink(href, file)
    const target = url && outputs.get(url)
    if (!target) continue
    const path = href.split(/[?#]/)[0]
    if (!path.startsWith('/') && path.endsWith('.md')) continue
    let link = posix.relative(posix.dirname(file), target)
    if (!link.startsWith('.')) link = './' + link
    link = encodePath(link) + href.slice(path.length)
    edits.push({ start, end, text: html ? escapeHtml(link) : link })
  }
  for (const { start, end, text } of edits.sort((a, b) => b.start - a.start)) {
    markdown = markdown.slice(0, start) + text + markdown.slice(end)
  }
  return markdown
}

const escapeLabel = (text: string) => text.replace(/[\\[\]]/g, '\\$&')

function renderCrumbs(crumbs: Crumb[]) {
  return crumbs.map(crumb => crumb.link ? `[${escapeLabel(crumb.title)}](${crumb.link})` : escapeLabel(crumb.title)).join(' > ')
}

/** The breadcrumb line of a page; as in the HTML page, empty for pages outside the tree. */
export function renderBreadcrumb(url: string, crumbs: Map<string, Crumb[]>) {
  const list = crumbs.get(url) ?? []
  return list.length ? `> Location: ${renderCrumbs(list)}` : ''
}

/** The breadcrumbs of a linked page, or its title for pages outside the tree. */
export function refCrumbs(ref: PageRef, crumbs: Map<string, Crumb[]>): Crumb[] {
  return crumbs.get(ref.url) ?? [{ title: ref.title, ...ref.dead ? {} : { link: ref.url } }]
}

/** The related links of a page, as in the HTML page; empty without links. */
export function renderRelatedLinks(outlinks: PageRef[], backlinks: PageRef[], crumbs: Map<string, Crumb[]>) {
  const section = (title: string, refs: PageRef[]) => refs.length
    ? `**${title}**\n\n${refs.map(ref => `- ${renderCrumbs(refCrumbs(ref, crumbs))}`).join('\n')}`
    : ''
  const sections = [section('Links on this page', outlinks), section('Linked from', backlinks)].filter(Boolean)
  return sections.length ? ['---', ...sections].join('\n\n') : ''
}

function readFrontmatter(source: string): { data: Record<string, unknown>; body: string } {
  const match = source.match(FRONTMATTER_RE)
  if (!match) return { data: {}, body: source }
  let data: unknown
  try {
    data = load(match[1])
  } catch {}
  return { data: data && typeof data === 'object' ? data as Record<string, unknown> : {}, body: source.slice(match[0].length) }
}

export interface ExportOptions {
  pipeline: SourcePipeline
  graph: Graph
  /** Site base, such as `/`. */
  base: string
}

/**
 * Builds the Markdown output of a page:
 * - the frontmatter is reduced to `description` (if any) and `url`, the URL of the output itself;
 * - the source is transformed with the `markdown` target of the pipeline;
 * - the breadcrumb line precedes the content, and the related links follow it;
 * - links to pages refer to the output files, relative to the output of the page.
 */
export function exportPage(source: string, ctx: Omit<SourceContext, 'target'>, { pipeline, graph, base }: ExportOptions) {
  const { file } = ctx
  const { data, body } = readFrontmatter(pipeline.run(source, { file, target: 'markdown' }))
  const url = fileToUrl(file)
  const crumbs = indexCrumbs(graph.tree)
  const outputs = outputPaths(graph.titles.keys())
  const parts = [
    renderBreadcrumb(url, crumbs),
    collapseBlankLines(body),
    renderRelatedLinks(graph.outlinks[url] ?? [], graph.backlinks[url] ?? [], crumbs),
  ].filter(Boolean).map(part => normalizeLinks(part, file, outputs))
  const fields = [
    ...typeof data.description === 'string' ? [`description: ${JSON.stringify(data.description)}`] : [],
    `url: ${base}${file}`,
  ]
  const frontmatter = `---\n${fields.join('\n')}\n---\n`
  return parts.length ? `${frontmatter}\n${parts.join('\n\n')}\n` : frontmatter
}
