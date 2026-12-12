import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { createMarkdownRenderer } from 'vitepress'
import type { Source } from '@cordisjs/docs-cli'
import { MountTable, type Mount } from '@cordisjs/docs-cli'
import { deadLinks } from '../../src/plugins/page-graph/dead-links.ts'
import { parsePage } from '../../src/plugins/page-graph/parse.ts'
import { SourcePipeline } from '../../src/plugins/source-transforms/index.ts'
import { docLink, docLinks, expandLinks, type LinkContext } from '../../src/plugins/doc-links/index.ts'

const source = (id: string) => ({ id, repo: `cordiverse/${id}`, branch: 'main', path: 'docs', dir: `/unused/${id}` }) as Source
const mount = (url: string, id: string, fragment: string): Mount =>
  ({ url, dir: url.slice(1, -1), source: source(id), fragment, entries: [] })
const mounts = new MountTable([
  mount('/guide/cordis/', 'cordis', 'guide'),
  mount('/reference/cordis/', 'cordis', 'reference'),
  mount('/guide/webui/', 'webui', 'guide'),
])
// Files other than pages that exist, relative to srcDir.
const files = new Set(['guide/cordis/images/logo.svg', 'images/site.png'])
const ctx: LinkContext = { srcDir: '/site/docs', mounts, exists: file => files.has(file) }

describe('doc: links', () => {
  test('paths of the content directory are mapped through the mounts', () => {
    const cases: [string, string, string][] = [
      ['guide/webui/index.md', 'doc:cordis/guide/index.md', '../cordis/index.md'],
      ['reference/cordis/core/fiber.md', 'doc:webui/guide/market.md#install', '../../../guide/webui/market.md#install'],
      ['guide/cordis/index.md', 'doc:site/index.md', '../../index.md'],
      ['index.md', 'doc:cordis/reference/core/context.md', './reference/cordis/core/context.md'],
      ['guide/cordis/index.md', 'doc:cordis/guide/start.md?x=1', './start.md?x=1'],
      ['guide/webui/index.md', 'doc:cordis/guide/images/logo.svg', '../cordis/images/logo.svg'],
    ]
    for (const [file, href, expected] of cases) {
      assert.equal(expandLinks(`[x](${href})`, file, ctx), `[x](${expected})`, `${file}: ${href}`)
    }
  })

  test('the doc: link of a page refers to its source', () => {
    assert.equal(docLink('reference/cordis/core/context.md', mounts), 'doc:cordis/reference/core/context.md')
    assert.equal(docLink('about.md', mounts), 'doc:site/about.md')
  })

  test('only destinations are replaced; code and other text are untouched', () => {
    const input = [
      '---',
      'title: "[x](doc:unknown/a.md)"',
      '---',
      '',
      '> [ref][r]',
      '>',
      '> [r]: doc:cordis/guide/index.md "Title"',
      '',
      '| a | b |',
      '|---|---|',
      '| [a](doc:cordis/guide/a.md) | [a](doc:cordis/guide/a.md) |',
      '',
      '<a href="doc:cordis/guide/index.md?a=1&amp;b=2">html</a>',
      '',
      '<doc:cordis/guide/index.md>',
      '',
      '`[x](doc:unknown/a.md)`',
      '',
      '```md',
      '[x](doc:unknown/a.md)',
      '[y](../../../outside.md)',
      '```',
      '',
      '    [indented](doc:unknown/a.md)',
      '',
      '<code><a href="doc:unknown/a.md">x</a></code>',
      '',
    ].join('\n')
    const expected = input
      .replace('> [r]: doc:cordis/guide/index.md "Title"', '> [r]: ./guide/cordis/index.md "Title"')
      .replace('| [a](doc:cordis/guide/a.md) | [a](doc:cordis/guide/a.md) |', '| [a](./guide/cordis/a.md) | [a](./guide/cordis/a.md) |')
      .replace('href="doc:cordis/guide/index.md?a=1&amp;b=2"', 'href="./guide/cordis/index.md?a=1&amp;b=2"')
      .replace('<doc:cordis/guide/index.md>', '[doc:cordis/guide/index.md](<./guide/cordis/index.md>)')
    assert.equal(expandLinks(input, 'about.md', ctx), expected)
  })

  test('invalid links are reported with their location', () => {
    assert.throws(() => expandLinks('\n[x](doc:unknown/a.md)', 'guide/cordis/index.md', ctx), /^Error: docs\/guide\/cordis\/index\.md:2: "doc:unknown\/a\.md": source "unknown" has no mounted fragment/)
    assert.throws(() => expandLinks('[x](doc:webui/reference/index.md)', 'index.md', ctx), /webui:reference is not mounted/)
    for (const href of ['doc:cordis/../site/index.md', 'doc:cordis//guide/index.md', 'doc:cordis/guide', 'doc:cordis']) {
      assert.throws(() => expandLinks(`[x](${href})`, 'guide/cordis/index.md', ctx), /docs\/guide\/cordis\/index\.md:1: /, href)
    }
  })
})

describe('relative links', () => {
  test('links of source pages are written in the source repository and mapped to the site', () => {
    const cases: [string, string, string][] = [
      // guide/cordis/core/context.md is guide/core/context.md in the source.
      ['guide/cordis/core/context.md', '[a](./fiber.md#x)', '[a](./fiber.md#x)'],
      ['guide/cordis/core/context.md', '[a](../../reference/core/fiber.md)', '[a](../../../reference/cordis/core/fiber.md)'],
      ['guide/cordis/core/context.md', '[a](../../reference/)', '[a](../../../reference/cordis/)'],
      ['guide/cordis/core/context.md', '![a](../images/logo.svg)', '![a](../images/logo.svg)'],
      ['reference/cordis/index.md', '[a](../guide/index.md)', '[a](../../guide/cordis/index.md)'],
      ['guide/cordis/index.md', '[a](/guide/) [b](https://example.com) [c](#x) [d](./)', '[a](/guide/) [b](https://example.com) [c](#x) [d](./)'],
    ]
    for (const [file, input, expected] of cases) assert.equal(expandLinks(input, file, ctx), expected, `${file}: ${input}`)
  })

  test('links of site pages are kept', () => {
    const input = '[a](../guide/cordis/index.md) [b](../index.md) ![c](../images/site.png)'
    assert.equal(expandLinks(input, 'about/index.md', ctx), input)
  })

  test('links leaving the content directory, unmounted targets and missing files are errors', () => {
    const input = '# Title\n\n[a](./ok.md)\n\n[b](../../../site/index.md)\n\n<img src="../../webui/logo.png">\n\n![c](./missing.png)\n'
    assert.throws(() => expandLinks(input, 'guide/cordis/core/index.md', ctx), (error: Error) => {
      assert.deepEqual(error.message.split('\n'), [
        'docs/guide/cordis/core/index.md:5: relative link "../../../site/index.md" leaves the content directory of source "cordis"',
        'docs/guide/cordis/core/index.md:7: relative link "../../webui/logo.png" refers to cordis:webui/logo.png, but cordis:webui is not mounted in site.yaml',
        'docs/guide/cordis/core/index.md:9: relative link "./missing.png" refers to a missing file docs/guide/cordis/core/missing.png',
      ])
      return true
    })
    assert.throws(() => expandLinks('[a](../../outside.md)', 'about/index.md', ctx), /leaves docs\//)
    assert.throws(() => expandLinks('![a](./gone.png)', 'index.md', ctx), /missing file docs\/gone\.png/)
  })
})

describe('VitePress renderer', () => {
  test('pages are parsed and rendered with expanded links; missing targets are marked', async () => {
    const srcDir = mkdtempSync(join(tmpdir(), 'cordis-docs-'))
    try {
      const local = { ...ctx, srcDir }
      const md = await createMarkdownRenderer(srcDir, {
        config(md) {
          const pipeline = new SourcePipeline(local)
          pipeline.register(docLinks(local))
          pipeline.markdown(md)
          deadLinks(md, { srcDir, urls: new Set(['/guide/cordis', '/guide/webui/market']) })
        },
      })
      const input = '---\ndescription: Market\nsidebarTitle: Short\n---\n\n# Market `plugin`\n\n[guide](doc:cordis/guide/index.md)\n\n## Install `x`\n\n### Detail {#custom}\n'
      const page = parsePage(md, input, 'guide/webui/market.md', srcDir)
      assert.equal(page.h1, 'Market plugin')
      assert.equal(page.sidebarTitle, 'Short')
      assert.equal(page.description, 'Market')
      assert.deepEqual(page.links, [{ href: '../cordis/index.md', text: 'guide', line: 8 }])
      assert.deepEqual([...page.headings!], [['install-x', 'Install x'], ['custom', 'Detail']])
      const html = await md.renderAsync(input, { path: join(srcDir, 'guide/webui/market.md'), relativePath: 'guide/webui/market.md' })
      assert.match(html, /<a href="(\.\/)?\.\.\/cordis\/">/)
      const dead = await md.renderAsync('[gone](doc:cordis/guide/gone.md)', { realPath: join(srcDir, 'guide/webui/market.md') })
      assert.match(dead, /class="dead-link" title="Page not found: \/guide\/cordis\/gone"/)
      assert.throws(() => parsePage(md, '\n\n[x](../../outside.md)', 'guide/webui/market.md', srcDir), /market\.md:3: /)
    } finally {
      rmSync(srcDir, { recursive: true, force: true })
    }
  })
})
