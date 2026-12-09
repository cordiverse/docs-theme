import assert from 'node:assert/strict'
import { pruneNav } from '../../src/plugins/page-graph/index.ts'
import { describe, test } from 'node:test'
import type { LayoutEntry, SidebarLayout } from '@cordisjs/docs-cli'
import { indexCrumbs } from '../../src/plugins/page-graph/crumbs.ts'
import { buildGraph, type GraphLayout, type ParsedPage } from '../../src/plugins/page-graph/graph.ts'
import { buildSidebar, buildTree } from '../../src/plugins/page-graph/navigation.ts'
import { scorePage, suggestPages } from '../../src/plugins/page-graph/suggest.ts'
import type { TreeNode } from '../../src/plugins/page-graph/types.ts'
import { fileToUrl, resolveLink } from '../../src/plugins/page-graph/url.ts'

const page = (file: string): LayoutEntry => ({ kind: 'page', file })
const group = (text: string, items: LayoutEntry[]): LayoutEntry => ({ kind: 'group', text, items })
const link = (file: string, items: LayoutEntry[]): LayoutEntry => ({ kind: 'link', file, items })

const titles: Record<string, string> = {
  'guide/cordis/index.md': 'Guide',
  'guide/cordis/start.md': 'Getting Started',
  'guide/cordis/core/index.md': 'Core Concepts',
  'guide/cordis/core/context.md': 'Context',
  'reference/index.md': 'API Reference',
  'reference/cordis/index.md': 'Cordis Packages',
  'reference/cordis/fiber.md': 'Fiber',
}
const titleOf = (file: string) => titles[file] ?? file

const sidebars: SidebarLayout[] = [
  {
    key: '/guide/cordis/',
    entries: [
      page('guide/cordis/index.md'),
      group('Basics', [page('guide/cordis/start.md')]),
      link('guide/cordis/core/index.md', [page('guide/cordis/core/context.md')]),
    ],
  },
  {
    key: '/reference/',
    entries: [
      page('reference/index.md'),
      group('Cordis', [link('reference/cordis/index.md', [page('reference/cordis/fiber.md')])]),
    ],
  },
]

const nav = [
  { text: 'Guide', items: [{ text: 'Cordis', link: '/guide/cordis/' }] },
  { text: 'Reference', link: '/reference/' },
  { text: 'GitHub', link: 'https://github.com/cordiverse' },
]

/** Reduces a tree to titles for comparison. */
function shape(nodes: TreeNode[]): unknown[] {
  return nodes.map(node => node.children.length ? { [node.title]: shape(node.children) } : node.title)
}

describe('URLs', () => {
  test('page paths map to URLs', () => {
    assert.equal(fileToUrl('index.md'), '/')
    assert.equal(fileToUrl('guide/cordis/index.md'), '/guide/cordis')
    assert.equal(fileToUrl('guide/cordis/core/context.md'), '/guide/cordis/core/context')
  })

  test('links are resolved against the path of the page', () => {
    assert.equal(resolveLink('./fiber.md', 'reference/cordis/context.md'), '/reference/cordis/fiber')
    assert.equal(resolveLink('../../guide/cordis/index.md#hash', 'reference/cordis/context.md'), '/guide/cordis')
    assert.equal(resolveLink('../', 'reference/cordis/core/index.md'), '/reference/cordis')
    assert.equal(resolveLink('/guide/lifecycle', 'index.md'), '/guide/lifecycle')
    assert.equal(resolveLink('https://example.com', 'index.md'), null)
    assert.equal(resolveLink('#anchor', 'index.md'), null)
    assert.equal(resolveLink('./image.png', 'guide/index.md'), null)
  })
})

describe('sidebars', () => {
  test('each sidebar of site.yaml becomes a VitePress sidebar with its groups', () => {
    assert.deepEqual(buildSidebar(sidebars, titleOf), {
      '/guide/cordis/': [
        { text: 'Guide', link: '/guide/cordis/', items: [] },
        { text: 'Basics', items: [{ text: 'Getting Started', link: '/guide/cordis/start' }] },
        { text: 'Core Concepts', link: '/guide/cordis/core/', items: [{ text: 'Context', link: '/guide/cordis/core/context' }] },
      ],
      '/reference/': [
        { text: 'API Reference', link: '/reference/', items: [] },
        {
          text: 'Cordis',
          items: [{ text: 'Cordis Packages', link: '/reference/cordis/', items: [{ text: 'Fiber', link: '/reference/cordis/fiber' }] }],
        },
      ],
    })
  })
})

describe('page tree and breadcrumbs', () => {
  const tree = buildTree(nav, sidebars, titleOf)

  test('sidebars are attached to the navigation items linking to their keys', () => {
    assert.deepEqual(shape(tree), [
      { Guide: [{ Cordis: ['Guide', { Basics: ['Getting Started'] }, { 'Core Concepts': ['Context'] }] }] },
      { Reference: ['API Reference', { Cordis: [{ 'Cordis Packages': ['Fiber'] }] }] },
      'GitHub',
    ])
  })

  test('breadcrumbs follow the linked items of the navigation and the sidebar groups', () => {
    const crumbs = indexCrumbs(tree)
    assert.deepEqual(crumbs.get('/guide/cordis/core/context'), [
      { title: 'Cordis', link: '/guide/cordis/' },
      { title: 'Core Concepts', link: '/guide/cordis/core/' },
      { title: 'Context', link: '/guide/cordis/core/context' },
    ])
    // Groups without a page, such as the navigation item Guide and the sidebar group Basics, are omitted.
    assert.deepEqual(crumbs.get('/guide/cordis/start'), [
      { title: 'Cordis', link: '/guide/cordis/' },
      { title: 'Getting Started', link: '/guide/cordis/start' },
    ])
    // The index page of a sidebar and the navigation item linking to it count once.
    assert.deepEqual(crumbs.get('/guide/cordis'), [{ title: 'Cordis', link: '/guide/cordis/' }])
    assert.deepEqual(crumbs.get('/reference/cordis/fiber'), [
      { title: 'Reference', link: '/reference/' },
      { title: 'Cordis Packages', link: '/reference/cordis/' },
      { title: 'Fiber', link: '/reference/cordis/fiber' },
    ])
    assert.equal(crumbs.get('/'), undefined)
  })

  test('a sidebar without a navigation item contributes roots', () => {
    assert.deepEqual(shape(buildTree([], sidebars.slice(1), titleOf)), ['API Reference', { Cordis: [{ 'Cordis Packages': ['Fiber'] }] }])
  })
})

describe('link graph', () => {
  const parsed = (file: string, h1: string, hrefs: string[]): ParsedPage =>
    ({ file, h1, links: hrefs.map((href, index) => ({ href, line: index + 1 })) })
  const layout: GraphLayout = { nav, sidebars }

  test('outlinks and backlinks follow tree order; dead and external links are separated', () => {
    const graph = buildGraph([
      parsed('index.md', 'Home', ['./guide/cordis/']),
      parsed('guide/cordis/index.md', 'Guide', ['./core/context.md', './start.md', './missing.md', 'https://github.com', '#self', './index.md', '../../']),
      parsed('guide/cordis/start.md', 'Getting Started', ['./index.md']),
      parsed('guide/cordis/core/context.md', 'Context', ['../index.md']),
    ], layout)
    assert.deepEqual(graph.outlinks['/guide/cordis'], [
      { url: '/guide/cordis/start', title: 'Getting Started' },
      { url: '/guide/cordis/core/context', title: 'Context' },
      { url: '/', title: 'Home' },
      { url: '/guide/cordis/missing', title: 'missing', dead: true },
    ])
    assert.deepEqual(graph.backlinks['/guide/cordis'], [
      { url: '/guide/cordis/start', title: 'Getting Started' },
      { url: '/guide/cordis/core/context', title: 'Context' },
      { url: '/', title: 'Home' },
    ])
    assert.deepEqual(graph.external['/guide/cordis'], [{ url: 'https://github.com', title: 'https://github.com' }])
    assert.deepEqual(graph.dead, [{ file: 'guide/cordis/index.md', line: 3, href: './missing.md', url: '/guide/cordis/missing' }])
  })

  test('titles follow sidebarTitle ?? h1', () => {
    const graph = buildGraph([{ file: 'guide/cordis/index.md', h1: 'Guide', sidebarTitle: 'Overview', links: [] }], layout)
    assert.equal(graph.titles.get('guide/cordis/index.md'), 'Overview')
  })
})

describe('suggestions', () => {
  const tree = buildTree(nav, sidebars, titleOf)

  test('a page moved to another directory is found by its slug', () => {
    assert.equal(suggestPages('/api/cordis/fiber', tree)[0].url, '/reference/cordis/fiber')
  })

  test('a misspelled slug is found by edit distance', () => {
    assert.equal(suggestPages('/guide/cordis/core/contxt', tree)[0].url, '/guide/cordis/core/context')
  })

  test('scores rank a common prefix above an unrelated page', () => {
    assert(scorePage('/reference/cordis/events', '/reference/cordis/fiber', 'Fiber') > scorePage('/reference/cordis/events', '/guide/cordis/start', 'Getting Started'))
  })

  test('groups, the root and the target itself are not suggested', () => {
    const suggestions = suggestPages('/guide/cordis/core', tree, 20)
    assert(suggestions.every(suggestion => suggestion.url && suggestion.url !== '/guide/cordis/core'))
    assert.equal(new Set(suggestions.map(suggestion => suggestion.url)).size, suggestions.length)
  })
})

describe('navigation without published pages', () => {
  test('items of unpublished pages and groups left without items are dropped', () => {
    const nav = [
      { text: 'Guide', items: [
        { text: 'Cordis', link: '/guide/cordis/' },
        { text: 'Standard Components', link: '/guide/std/' },
      ] },
      { text: 'Reference', link: '/reference/cordis/' },
      { text: 'Blog', items: [{ text: 'Post', link: '/blog/post' }] },
    ]
    const urls = new Set([fileToUrl('guide/cordis/index.md')])
    const { nav: pruned, warnings } = pruneNav(nav, urls)
    assert.deepEqual(pruned, [{ text: 'Guide', items: [{ text: 'Cordis', link: '/guide/cordis/' }] }])
    assert.equal(warnings.length, 3, warnings.join('\n'))
  })
})
