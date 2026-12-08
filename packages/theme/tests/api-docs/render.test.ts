import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { entryAnchor, findAnchorConflicts } from '../../src/plugins/api-docs/anchor.ts'
import { renderDoc, renderEntry, renderHeading, signatureGroups } from '../../src/plugins/api-docs/render.ts'
import type { DocsEntry } from '@cordisjs/docs-cli'

function entry(id: string, fields: Partial<DocsEntry> = {}): DocsEntry {
  const path = id.slice(id.indexOf(':') + 1)
  return {
    id, path, module: id.slice(0, id.indexOf(':')), name: path.split(/[#.]/).pop()!,
    kind: 'method', file: 'src/index.ts', line: 1, stability: 'stable', signature: 'f(): void', ...fields,
  }
}

describe('anchors', () => {
  test('anchors are derived from entry ids', () => {
    const cases: [string, string][] = [
      ['cordis:Context#use', 'cordis-Context-use'],
      ['cordis:Service.init', 'cordis-Service.init'],
      ['cordis:Events#"cli/error"', 'cordis-Events-cli_error'],
      ['cordis:Context#"std:cli"', 'cordis-Context-std_cli'],
      ['@cordisjs/fs:FsError.[Symbol.hasInstance]', 'cordisjs-fs-FsError.Symbol_hasInstance'],
      ['@cordisjs/http:Http#()', 'cordisjs-http-Http-_'],
      ['@cordisjs/cli-cordis/worker:start', 'cordisjs-cli-cordis-worker-start'],
    ]
    for (const [id, anchor] of cases) assert.equal(entryAnchor(id), anchor, id)
  })

  test('ids sharing an anchor are reported', () => {
    assert.deepEqual(findAnchorConflicts(['a:X#"y"', 'a:X#y', 'a:X.y']), ['API entries "a:X#"y"", "a:X#y" share the anchor "a-X-y"'])
  })

  // A real catalog, such as `.sources/cordis/.release/api-catalog.json` of a site.
  const real = process.env.API_CATALOG ?? ''
  test('anchors of a real catalog are URL-safe and distinct', { skip: !real || !existsSync(real) }, () => {
    const ids = Object.keys(JSON.parse(readFileSync(real, 'utf8')).entries)
    for (const id of ids) assert.match(entryAnchor(id), /^[\w$.-]+$/, id)
    assert.deepEqual(findAnchorConflicts(ids), [])
  })
})

describe('headings', () => {
  test('the heading shows the display name, the stability badge and the anchor', () => {
    assert.equal(renderHeading(entry('cordis:Context#use'), 3), '### `Context#use()` {#cordis-Context-use}')
    assert.equal(renderHeading(entry('cordis:Service.init', { kind: 'property' }), 2), '## `Service.init` {#cordis-Service.init}')
    assert.equal(renderHeading(entry('cordis:Events#"cli/error"', { stability: 'experimental' }), 2),
      '## `Events#"cli/error"` <Badge type="warning" text="experimental" /> {#cordis-Events-cli_error}')
    assert.equal(renderHeading(entry('cordis:Fiber#await', { stability: 'deprecated' }), 4),
      '#### `Fiber#await()` <Badge type="danger" text="deprecated" /> {#cordis-Fiber-await}')
    assert.equal(renderHeading(entry('a:Cli#constructor', { kind: 'constructor' }), 2), '## `new Cli()` {#a-Cli-constructor}')
  })
})

describe('documentation', () => {
  test('all parts are rendered in order', () => {
    const blocks = renderDoc({
      summary: 'Summary.',
      remarks: 'Remarks.',
      params: [{ name: 'options.timeout', text: 'first line\nsecond line' }],
      returns: 'the result.',
      see: ['[`Context.on`](api:cordis:Context#on)', '<https://example.com>'],
      deprecated: 'Use `x` instead.',
      examples: ['```ts\nctx.use(foo)\n```', 'ctx.use(bar)'],
      mode: 'serial',
      tags: [{ name: 'throws', text: '`TypeError` on failure.' }, { name: 'sealed', text: '' }],
    }, 3)
    assert.deepEqual(blocks, [
      '::: warning Deprecated\nUse `x` instead.\n:::',
      'Summary.',
      'Remarks.',
      '**Parameters**',
      '- `options.timeout` — first line\n  second line',
      '**Returns:** the result.',
      '**Dispatch mode:** `serial`',
      '**Examples**',
      '```ts\nctx.use(foo)\n```',
      '```ts\nctx.use(bar)\n```',
      '**See also**',
      '- [`Context.on`](api:cordis:Context#on)\n- <https://example.com>',
      '**Throws:** `TypeError` on failure.',
      '**Sealed**',
    ])
  })

  test('headings in documentation text are placed below the entry heading', () => {
    const [remarks] = renderDoc({ remarks: '## Setup\n\n```md\n# code\n```\n\n### Detail' }, 3)
    assert.equal(remarks, '#### Setup\n\n```md\n# code\n```\n\n##### Detail')
    const [deep] = renderDoc({ remarks: '# A\n\n## B' }, 6)
    assert.equal(deep, '###### A\n\n###### B')
  })

  test('code fences and containers are longer than their content', () => {
    const [warning] = renderDoc({ deprecated: 'See\n::: tip\nx\n:::' }, 2)
    assert.equal(warning, ':::: warning Deprecated\nSee\n::: tip\nx\n:::\n::::')
    const text = renderEntry(entry('a:f', { kind: 'function', signature: 'f(): ```' }), 2)
    assert.match(text, /\n````ts\nf\(\): ```\n````/)
  })
})

describe('overloads', () => {
  const sig = (n: number) => `f(a${n}): void`
  test('undocumented overloads share the documentation of the preceding one', () => {
    const groups = signatureGroups(entry('a:f', {
      signature: [1, 2, 3, 4, 5].map(sig).join('\n'),
      doc: { summary: 'One.' },
      overloads: [
        { signature: sig(1) },
        { signature: sig(2), doc: { summary: 'One.' } },
        { signature: sig(3) },
        { signature: sig(4), doc: { summary: 'Two.' } },
        { signature: sig(5) },
      ],
    }))
    assert.deepEqual(groups, [
      { signatures: [sig(1)], doc: undefined },
      { signatures: [sig(2), sig(3)], doc: { summary: 'One.' } },
      { signatures: [sig(4), sig(5)], doc: { summary: 'Two.' } },
    ])
  })

  test('without documented overloads, the entry documentation applies to all signatures', () => {
    const groups = signatureGroups(entry('a:f', {
      signature: `${sig(1)}\n${sig(2)}`,
      doc: { summary: 'Inherited.' },
      overloads: [{ signature: sig(1) }, { signature: sig(2) }],
    }))
    assert.deepEqual(groups, [{ signatures: [sig(1), sig(2)], doc: { summary: 'Inherited.' } }])
  })

  test('each group renders its signatures in one code block followed by its documentation', () => {
    const text = renderEntry(entry('a:X#f', {
      overloads: [
        { signature: sig(1), doc: { summary: 'One.' } },
        { signature: sig(2) },
        { signature: sig(3), doc: { summary: 'Two.', deprecated: 'Old.' } },
      ],
      doc: { summary: 'One.' },
    }), 2)
    assert.equal(text, [
      '## `X#f()` {#a-X-f}',
      '```ts\nf(a1): void\nf(a2): void\n```',
      'One.',
      '```ts\nf(a3): void\n```',
      '::: warning Deprecated\nOld.\n:::',
      'Two.',
    ].join('\n\n'))
  })
})
