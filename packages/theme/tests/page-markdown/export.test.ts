import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Source } from '@cordisjs/docs-cli'
import { docLinks } from '../../src/plugins/doc-links/index.ts'
import { MountTable } from '@cordisjs/docs-cli'
import { buildGraph } from '../../src/plugins/page-graph/graph.ts'
import { SourcePipeline } from '../../src/plugins/source-transforms/index.ts'
import { exportPage, normalizeLinks, outputPaths } from '../../src/plugins/page-markdown/export.ts'
import { audienceTags } from '../../src/plugins/page-markdown/tags.ts'

const cordis = { id: 'cordis', repo: 'cordiverse/cordis', branch: 'main', path: 'docs', dir: '/unused' } as Source
const mounts = new MountTable([
  { url: '/guide/cordis/', dir: 'guide/cordis', source: cordis, fragment: 'guide', entries: [] },
  { url: '/reference/cordis/', dir: 'reference/cordis', source: cordis, fragment: 'reference', entries: [] },
])
const srcDir = '/site/docs'

const graph = buildGraph([
  { file: 'index.md', h1: 'Home', links: [] },
  { file: 'guide/cordis/index.md', h1: 'Guide', links: [] },
  { file: 'guide/cordis/start.md', h1: 'Getting Started', links: [{ href: '../../reference/cordis/core/context.md' }] },
  { file: 'reference/cordis/core/context.md', h1: 'Context', links: [] },
], {
  nav: [{ text: 'Guide', items: [{ text: 'Cordis', link: '/guide/cordis/' }] }],
  sidebars: [{
    key: '/guide/cordis/',
    entries: [{ kind: 'page', file: 'guide/cordis/index.md' }, { kind: 'group', text: 'Basics', items: [{ kind: 'page', file: 'guide/cordis/start.md' }] }],
  }],
})
const outputs = outputPaths(graph.titles.keys())

describe('link normalization', () => {
  test('page links refer to the relative paths of the output files', () => {
    const cases: [string, string][] = [
      ['[a](/guide/cordis/start#install)', '[a](./start.md#install)'],
      ['[a](/reference/cordis/core/context)', '[a](../../reference/cordis/core/context.md)'],
      ['[a](/guide/cordis/)', '[a](./index.md)'],
      ['[a](./)', '[a](./index.md)'],
      ['[a](../../reference/cordis/core/context)', '[a](../../reference/cordis/core/context.md)'],
      ['[a](/)', '[a](../../index.md)'],
      ['<a href="/guide/cordis/start?x=1&amp;y=2">a</a>', '<a href="./start.md?x=1&amp;y=2">a</a>'],
    ]
    for (const [input, expected] of cases) assert.equal(normalizeLinks(input, 'guide/cordis/start.md', outputs), expected, input)
  })

  test('relative .md links, missing pages, other files, external links and code are kept', () => {
    const input = '[a](./index.md) [b](/guide/missing) ![c](./logo.png) [d](https://example.com) `[e](/guide/cordis/)`\n\n```\n[f](/guide/cordis/)\n```'
    assert.equal(normalizeLinks(input, 'guide/cordis/start.md', outputs), input)
  })
})

describe('page export', () => {
  const pipeline = new SourcePipeline({ srcDir })
  pipeline.register(docLinks({ srcDir, mounts }))
  pipeline.register(audienceTags())

  test('the output has reduced frontmatter, breadcrumbs, normalized links and related links', () => {
    const source = [
      '---',
      'sidebarTitle: Start',
      'description: "First: steps"',
      '---',
      '',
      '# Getting Started',
      '',
      '<llm-exclude>',
      'Only for readers.',
      '</llm-exclude>',
      '',
      '<llm-only>',
      'Only for LLMs, see [home](doc:site/index.md).',
      '</llm-only>',
      '',
      'See [Context](../reference/core/context.md) and [guide](/guide/cordis/).',
      '',
    ].join('\n')
    // Relative links are written in the source repository, where this page is guide/start.md.
    assert.equal(exportPage(source, { file: 'guide/cordis/start.md' }, { pipeline, graph, base: '/' }), [
      '---',
      'description: "First: steps"',
      'url: /guide/cordis/start.md',
      '---',
      '',
      '> Location: Guide > [Cordis](./index.md) > Basics > [Getting Started](./start.md)',
      '',
      '# Getting Started',
      '',
      'Only for LLMs, see [home](../../index.md).',
      '',
      'See [Context](../../reference/cordis/core/context.md) and [guide](./index.md).',
      '',
      '---',
      '',
      '**Links on this page**',
      '',
      // Pages outside the sidebars are listed by title.
      '- [Context](../../reference/cordis/core/context.md)',
      '',
    ].join('\n'))
  })

  test('backlinks are listed after the content', () => {
    const output = exportPage('# Context\n', { file: 'reference/cordis/core/context.md' }, { pipeline, graph, base: '/' })
    assert(output.endsWith('**Linked from**\n\n- Guide > [Cordis](../../../guide/cordis/index.md) > Basics > [Getting Started](../../../guide/cordis/start.md)\n'), output)
  })
})
