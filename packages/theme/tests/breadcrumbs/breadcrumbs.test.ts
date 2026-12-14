import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import MarkdownIt from 'markdown-it'
import { breadcrumbs } from '../../src/plugins/breadcrumbs/index.ts'
import { buildGraph, type ParsedPage } from '../../src/plugins/page-graph/graph.ts'
import { parsePage } from '../../src/plugins/page-graph/parse.ts'
import { SourcePipeline } from '../../src/plugins/source-transforms/index.ts'

const pages: ParsedPage[] = [
  { file: 'guide/index.md', h1: 'Guide', links: [] },
  { file: 'guide/fiber.md', h1: 'Fiber', links: [], headings: new Map([['tasks', 'Tasks']]) },
  { file: 'about.md', h1: 'About', links: [] },
]
const graph = buildGraph(pages, {
  nav: [{ text: 'Guide', link: '/guide/' }],
  sidebars: [{ key: '/guide/', entries: [{ kind: 'link', file: 'guide/index.md', items: [{ kind: 'page', file: 'guide/fiber.md' }] }] }],
})
const transform = breadcrumbs(() => graph).transform

describe('breadcrumbs', () => {
  test('the html target renders the component with the page and the heading of the fragment', () => {
    assert.equal(
      transform('See: <Breadcrumb href="./fiber.md#tasks" />', { file: 'guide/index.md', target: 'html' }),
      'See: <Breadcrumb url="/guide/fiber#tasks" title="Fiber" section="Tasks" />',
    )
    assert.equal(
      transform('<Breadcrumb href="./missing.md" />', { file: 'guide/index.md', target: 'html' }),
      '<Breadcrumb url="/guide/missing" title="missing" dead />',
    )
  })

  test('the markdown target renders the crumbs as links', () => {
    const md = (source: string) => transform(source, { file: 'guide/index.md', target: 'markdown' })
    assert.equal(md('See: <Breadcrumb href="./fiber.md#tasks" />'), 'See: [Guide](/guide/) > [Fiber](/guide/fiber) > [Tasks](/guide/fiber#tasks)')
    // Without the heading, the last crumb links to the fragment.
    assert.equal(md('<Breadcrumb href="./fiber.md#other" />'), '[Guide](/guide/) > [Fiber](/guide/fiber#other)')
    // A page outside the tree is shown by its title; a missing page is not linked.
    assert.equal(md('<Breadcrumb href="../about.md" />'), '[About](/about)')
    assert.equal(md('<Breadcrumb href="./missing.md" />'), 'missing')
  })

  test('breadcrumbs in code are kept, and links that are not pages are errors', () => {
    const code = '`<Breadcrumb href="./fiber.md" />`'
    assert.equal(transform(code, { file: 'guide/index.md', target: 'html' }), code)
    assert.throws(
      () => transform('\n<Breadcrumb href="https://example.com" />', { file: 'guide/index.md', target: 'html' }),
      /guide\/index\.md:2: breadcrumb "https:\/\/example\.com" does not link to a page/,
    )
  })

  test('the page graph records breadcrumbs as links', () => {
    const pipeline = new SourcePipeline({ srcDir: '/docs' })
    pipeline.register(breadcrumbs(() => undefined))
    const md = new MarkdownIt({ html: true })
    pipeline.markdown(md)
    const page = parsePage(md, '# Guide\n\nSee: <Breadcrumb href="./fiber.md#tasks" />\n\n<Breadcrumb href="../about.md" />\n', 'guide/index.md', '/docs')
    assert.deepEqual(page.links, [{ href: '/guide/fiber#tasks', line: 3 }, { href: '/about', line: 5 }])
  })
})
