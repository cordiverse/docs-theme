import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { entryAnchor, findAnchorConflicts, slugify } from '../../src/plugins/api-docs/anchor.ts'
import { internalizeLinks } from '../../src/plugins/api-docs/public.ts'
import { displayName, renderDoc, renderEntry, renderHeading, signatureGroups, typeFormatter, type RenderContext } from '../../src/plugins/api-docs/render.ts'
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
      ['cordis:Context#use', 'cordis-context-use'],
      ['cordis:Service.init', 'cordis-service.init'],
      ['cordis:Events#"cli/error"', 'cordis-events-cli_error'],
      ['cordis:Context#"std:cli"', 'cordis-context-std_cli'],
      ['@cordisjs/fs:FsError.[Symbol.hasInstance]', 'cordisjs-fs-fserror.symbol_hasinstance'],
      ['@cordisjs/http:Http#()', 'cordisjs-http-http-_'],
      ['@cordisjs/cli-cordis/worker:start', 'cordisjs-cli-cordis-worker-start'],
    ]
    for (const [id, anchor] of cases) assert.equal(entryAnchor(id), anchor, id)
  })

  test('the slugify function keeps anchors and slugifies other text as VitePress does', () => {
    for (const id of ['cordis:FiberState.ACTIVE', 'cordis:Context#"std:timer"', 'a:X#$y', 'cordis:Service.init']) {
      assert.equal(slugify(entryAnchor(id)), entryAnchor(id))
    }
    assert.equal(slugify('Context Mixins'), 'context-mixins')
    assert.equal(slugify('ctx.use()'), 'ctx-use')
    assert.equal(slugify('1. Intro'), '_1-intro')
  })

  test('ids sharing an anchor are reported', () => {
    assert.deepEqual(findAnchorConflicts(['a:X#"y"', 'a:X#y', 'a:X.y', 'a:x#Y']), ['API entries "a:X#"y"", "a:X#y", "a:x#Y" share the anchor "a-x-y"'])
    // An entry with a heading for each signature group has an anchor for each one.
    const anchors = (id: string) => id === 'a:X#f' ? ['a-x-f', 'a-x-f-1'] : [entryAnchor(id)]
    assert.deepEqual(findAnchorConflicts(['a:X#f', 'a:X#"f-1"'], anchors), ['API entries "a:X#f", "a:X#"f-1"" share the anchor "a-x-f-1"'])
  })

  // A real catalog, such as `.sources/cordis/.release/api-catalog.json` of a site.
  const real = process.env.API_CATALOG ?? ''
  test('anchors of a real catalog are URL-safe and distinct', { skip: !real || !existsSync(real) }, () => {
    const ids = Object.keys(JSON.parse(readFileSync(real, 'utf8')).entries)
    for (const id of ids) assert.match(entryAnchor(id), /^[a-z0-9_$.-]+$/, id)
    assert.deepEqual(findAnchorConflicts(ids), [])
  })
})

describe('headings', () => {
  // `cordis:Context` declares the instance name `ctx` by `@instance`.
  const ctx: RenderContext = { instance: id => id === 'cordis:Context' ? 'ctx' : undefined }

  test('instance members follow the instance name, and static members the owner path', () => {
    const name = (id: string, fields: Partial<DocsEntry> = {}) => displayName(entry(id, { kind: 'property', signature: 'x: number', ...fields }), ctx)
    assert.equal(name('cordis:Fiber#ctx'), 'fiber.ctx')
    assert.equal(name('cordis:Context#root'), 'ctx.root')
    assert.equal(name('a:Context#root'), 'context.root')
    assert.equal(name('a:HTTPServer#port'), 'httpServer.port')
    assert.equal(name('a:Http.ResponseTypes#"event-stream"'), 'responseTypes["event-stream"]')
    assert.equal(name('cordis:Context#[Spec.key]'), 'ctx[Spec.key]')
    assert.equal(name('cordis:Service.init'), 'Service.init')
    assert.equal(name('a:FsError.[Symbol.hasInstance]'), 'FsError[Symbol.hasInstance]')
  })

  test('names written relative to the scope of their declarations are shown with their paths', () => {
    const ctor = entry('a:Emitter#constructor', { kind: 'constructor', signature: 'constructor(options?: Options)', references: { Options: 'a:Emitter.Options', Context: 'a:Context' } })
    assert.equal(typeFormatter(ctor)('Options | Context'), '`Emitter.Options | Context`')
    assert.equal(typeFormatter(ctor, () => true)('Options'), '<span class="api-type" v-pre>[Emitter.Options](<api:a:Emitter.Options>)</span>')
  })

  test('an event is named in double quotes, and its heading names it as an event', () => {
    const event = (id: string, signature: string) => entry(id, { kind: 'method', event: true, signature })
    assert.equal(renderHeading(event('a:Events#"cli/error"', '"cli/error"(command: string, next: () => string): string'), 3),
      '### <span class="ignore-header">Event: </span>"cli/error" {#a-events-cli_error}')
    assert.equal(displayName(event('a:Events#"cli/error"', '"cli/error"(command: string): void')), '"cli/error"')
    assert.equal(renderHeading(event('a:Fiber.Events#update', 'update(this: Fiber, config: any): void'), 3),
      '### <span class="ignore-header">Event: </span>"update" {#a-fiber.events-update}')
    // The dispatch method follows the types of the signature.
    const text = renderEntry(entry('a:Fiber.Events#update', { kind: 'method', event: true, signature: 'update(config: any): void', doc: { summary: 'Updated.', dispatch: 'emit' } }), 3)
    assert.equal(text, '### <span class="ignore-header">Event: </span>"update" {#a-fiber.events-update}\n\n- `config`: `any`\n- dispatch: `emit`\n\nUpdated.')
  })

  test('called entries are followed by parentheses', () => {
    assert.equal(displayName(entry('cordis:Context#use', { signature: 'use(plugin: P, ...args: A): Fiber' }), ctx), 'ctx.use()')
    assert.equal(displayName(entry('a:start', { kind: 'function', signature: 'function start(config: Config): void' })), 'start()')
    assert.equal(displayName(entry('a:Cli#constructor', { kind: 'constructor', signature: 'constructor(ctx: Context): Cli' })), 'new Cli()')
    assert.equal(displayName(entry('a:Http#()', { kind: 'signature', signature: '(url: string): Promise<Response>;' })), 'http()')
    assert.equal(displayName(entry('a:C.Ctor#new()', { kind: 'signature', signature: 'new (ctx: Context): any;' })), 'new C.Ctor()')
    // A property of a function type is called.
    assert.equal(displayName(entry('a:Hook#callback', { kind: 'property', signature: 'callback?: ((...args: any[]) => void) | undefined' })), 'hook.callback()')
    assert.equal(displayName(entry('a:Hook#value', { kind: 'property', signature: 'value: () => void | string' })), 'hook.value()')
  })

  test('the heading shows the parameters, which the outline ignores, the stability badge and the anchor', () => {
    const effect = entry('cordis:Context#effect', { signature: 'effect<T>(execute: () => T, label?: string | undefined): T' })
    assert.equal(renderHeading(effect, 3, ctx), '### ctx.effect(<span class="ignore-header">execute, label?</span>) {#cordis-context-effect}')
    const emit = entry('cordis:Context#emit', { signature: 'emit(name: string, ...args: any[]): void', deprecated: true })
    assert.equal(renderHeading(emit, 4, ctx), '#### ctx.emit(<span class="ignore-header">name, ...args</span>) <Badge type="danger" text="deprecated" /> {#cordis-context-emit}')
    // Deprecation is independent of stability.
    assert.equal(renderHeading({ ...emit, stability: 'experimental' }, 4, ctx),
      '#### ctx.emit(<span class="ignore-header">name, ...args</span>) <Badge type="warning" text="experimental" /> <Badge type="danger" text="deprecated" /> {#cordis-context-emit}')
    assert.equal(renderHeading(entry('cordis:Fiber#dispose', { signature: 'dispose(): void' }), 2), '## fiber.dispose() {#cordis-fiber-dispose}')
    assert.equal(renderHeading(entry('cordis:Context#"std:cli"', { kind: 'property', signature: '"std:cli": Cli', stability: 'experimental' }), 2, ctx),
      '## ctx\\["std:cli"\\] <Badge type="warning" text="experimental" /> {#cordis-context-std_cli}')
  })
})

describe('types', () => {
  test('values show their types', () => {
    assert.equal(renderEntry(entry('cordis:Fiber#ctx', { kind: 'property', signature: 'readonly ctx: Context' }), 3), '### fiber.ctx {#cordis-fiber-ctx}\n\n- type: `Context`')
    assert.equal(renderEntry(entry('a:Config#path', { kind: 'property', signature: 'path?: string | undefined' }), 3), '### config.path {#a-config-path}\n\n- type: `string`')
    assert.equal(renderEntry(entry('a:Config#check', { kind: 'property', signature: 'check?: (() => boolean) | undefined' }), 3),
      '### config.check() {#a-config-check}\n\n- returns: `boolean`')
    assert.equal(renderEntry(entry('a:f', { kind: 'function', signature: 'function f(check?: (() => boolean) | undefined): void' }), 2),
      '## f(<span class="ignore-header">check?</span>) {#a-f}\n\n- `check`: `() => boolean`')
    assert.equal(renderEntry(entry('a:X', { kind: 'variable', signature: 'const X: {\n  readonly name: "x";\n}\nnamespace' }), 2), '## X {#a-x}\n\n- type: `{ readonly name: "x"; }`')
    assert.equal(renderEntry(entry('a:E.Code', { kind: 'variable', signature: 'const Code: {\n  readonly A: "a";\n}\ntype Code = keyof typeof Code;' }), 3),
      '### E.Code {#a-e.code}\n\n- type: `{ readonly A: "a"; }`')
    assert.equal(renderEntry(entry('a:K', { kind: 'type', signature: "type K<T = any> = 'a' | `${T}=>`;" }), 2), "## <span class=\"ignore-header\">Type: </span>K {#a-k}\n\n- type: `` 'a' | `${T}=>` ``")
  })

  test('calls show their parameters and return values with their documentation', () => {
    const text = renderEntry(entry('a:X#f', {
      signature: 'f<T>(this: X, cb: (value: T) => void, options?: Options | undefined, ...rest: [a: 1, b: 2]): Promise<T>',
      doc: {
        summary: 'Summary.',
        params: [{ name: 'cb', text: 'the callback.' }, { name: 'options.timeout', text: 'timeout\nin ms.' }, { name: 'other', text: 'other.' }],
        returns: 'the result.',
      },
    }), 2)
    assert.equal(text, [
      '## x.f(<span class="ignore-header">cb, options?, ...rest</span>) {#a-x-f}',
      [
        '- `cb`: `(value: T) => void` the callback.',
        '- `options`: `Options`',
        '  - `timeout`: timeout',
        '    in ms.',
        '- `rest`: `[a: 1, b: 2]`',
        '- returns: `Promise<T>` the result.',
        '- `other`: other.',
      ].join('\n'),
      'Summary.',
    ].join('\n\n'))
  })

  test('void return values without documentation and return values of constructors are omitted', () => {
    assert.equal(renderEntry(entry('a:f', { kind: 'function', signature: 'function f(a: A): void' }), 2), '## f(<span class="ignore-header">a</span>) {#a-f}\n\n- `a`: `A`')
    assert.equal(renderEntry(entry('a:C#constructor', { kind: 'constructor', signature: 'constructor(): C' }), 2), '## new C() {#a-c-constructor}')
  })

  test('names of types that refer to placed entries are links', () => {
    const references = { Fiber: 'a:Fiber', Instance: 'a:Instance', Http: 'a:Http', Hidden: 'a:Hidden' }
    const format = typeFormatter(entry('a:f', { references }), id => id !== 'a:Hidden')
    assert.equal(format('Fiber<Instance<P>> | undefined'),
      '<span class="api-type" v-pre>[Fiber](<api:a:Fiber>)\\<[Instance](<api:a:Instance>)\\<P\\>\\> \\| undefined</span>')
    // The types that the entry expands are not linked, as their declarations follow.
    const expands = [{ id: 'a:Fiber', code: 'class Fiber' }]
    assert.equal(typeFormatter(entry('a:f', { references, doc: { expands } }), () => true)('Fiber'), '`Fiber`')
    // The longest mapped prefix of a dotted name is linked.
    assert.equal(format('Http.Config'), '<span class="api-type" v-pre>[Http](<api:a:Http>).Config</span>')
    // String literals, member names and entries that are not placed are kept as code.
    assert.equal(format("{ Fiber: 'Fiber'; readonly Instance?: 1 } | Hidden"), "`{ Fiber: 'Fiber'; readonly Instance?: 1 } | Hidden`")
    assert.equal(format('T extends 1 ? Fiber : 2'), '<span class="api-type" v-pre>T extends 1 ? [Fiber](<api:a:Fiber>) : 2</span>')
    // Without placed entries, a type is inline code.
    assert.equal(typeFormatter(entry('a:f', { references }))('Fiber'), '`Fiber`')
  })

  test('expanded types follow the types of the signature in one code block', () => {
    const settled = entry('a:Fiber#settled', {
      kind: 'property',
      signature: 'readonly settled: Settled | undefined',
      doc: { summary: 'The result.', expands: [{ id: 'a:Fiber.Settled', code: 'type Settled =\n  | 1\n  | 2' }, { id: 'a:Fiber.Options', code: 'interface Options {}' }] },
    })
    assert.equal(renderEntry(settled, 3), [
      '### fiber.settled {#a-fiber-settled}',
      '- type: `Settled | undefined`',
      '```ts\ntype Settled =\n  | 1\n  | 2\n\ninterface Options {}\n```',
      'The result.',
    ].join('\n\n'))
  })

  test('enums list their members after the summary with their badges, without hidden members', () => {
    const e = entry('a:E', {
      kind: 'enum',
      signature: "const enum E { A, B = 'b', C, D }",
      doc: { summary: 'An enum.', see: ['x'] },
      members: [
        { name: 'A', stability: 'stable', doc: { summary: 'First\nline.' } },
        { name: 'B', value: "'b'", stability: 'experimental' },
        { name: 'C', stability: 'experimental', deprecated: true },
        { name: 'D', stability: 'stable' },
        { name: 'E', stability: 'stable', hidden: true },
      ],
    })
    assert.equal(renderEntry(e, 2), [
      '## <span class="ignore-header">Enum: </span>E {#a-e}',
      'An enum.',
      [
        '- `A`: First\n  line. {#a-e.a}',
        `- \`B\`: <Badge type="warning" text="experimental" /> \`'b'\` {#a-e.b}`,
        '- `C` <Badge type="warning" text="experimental" /> <Badge type="danger" text="deprecated" /> {#a-e.c}',
        '- `D` {#a-e.d}',
      ].join('\n'),
      '::: see\nx\n:::',
    ].join('\n\n'))
  })

  test('declarations show their heritage clauses and members', () => {
    assert.equal(renderEntry(entry('a:C', { kind: 'class', signature: 'class C<T extends A = B> extends Base<T> implements I, J<T>\nnamespace' }), 2),
      '## <span class="ignore-header">Class: </span>C {#a-c}\n\n- extends: `Base<T>`\n- implements: `I`, `J<T>`')
    // The heritage clauses of merged declarations are combined.
    assert.equal(renderEntry(entry('a:D', { kind: 'class', signature: "class D\ninterface D extends Pick<A, 'a'>\ninterface D extends B\nnamespace" }), 2),
      "## <span class=\"ignore-header\">Class: </span>D {#a-d}\n\n- extends: `Pick<A, 'a'>`, `B`")
    // Without members in the catalog, the members of the signature are shown.
    assert.equal(renderEntry(entry('a:E', { kind: 'enum', signature: "const enum E { A = 'a', B = 'b' }" }), 2), "## <span class=\"ignore-header\">Enum: </span>E {#a-e}\n\n- members: `A = 'a'`, `B = 'b'`")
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
      tags: [{ name: 'throws', text: '`TypeError` on failure.' }, { name: 'sealed', text: '' }],
    }, 3)
    assert.deepEqual(blocks, [
      '::: danger Deprecated\nUse `x` instead.\n:::',
      'Summary.',
      'Remarks.',
      '**Parameters**',
      '- `options.timeout` — first line\n  second line',
      '**Returns:** the result.',
      '**Examples**',
      '```ts\nctx.use(foo)\n```',
      '```ts\nctx.use(bar)\n```',
      '::: see\n- [`Context.on`](api:cordis:Context#on)\n- <https://example.com>\n:::',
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
    assert.equal(warning, ':::: danger Deprecated\nSee\n::: tip\nx\n:::\n::::')
    const [example] = renderDoc({ examples: ['f(): ```'] }, 2).slice(1)
    assert.equal(example, '````ts\nf(): ```\n````')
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

  test('without overloads, a signature spanning several lines is one signature', () => {
    const signature = 'const X: {\n  a: 1;\n}'
    assert.deepEqual(signatureGroups(entry('a:X', { kind: 'variable', signature })), [{ signatures: [signature], doc: undefined }])
  })

  test('hidden overloads are grouped and then removed', () => {
    const groups = signatureGroups(entry('a:f', {
      signature: [1, 2, 3, 4].map(sig).join('\n'),
      overloads: [
        { signature: sig(1), doc: { summary: 'One.' }, hidden: true },
        { signature: sig(2), hidden: true },
        { signature: sig(3) },
        { signature: sig(4), doc: { summary: 'Two.' }, hidden: true },
      ],
    }))
    assert.deepEqual(groups, [{ signatures: [sig(3)], doc: { summary: 'One.' } }])
  })

  test('a group is deprecated when all of its signatures are', () => {
    const groups = signatureGroups(entry('a:f', {
      signature: [1, 2, 3].map(sig).join('\n'),
      overloads: [
        { signature: sig(1), doc: { summary: 'One.' }, deprecated: true },
        { signature: sig(2) },
        { signature: sig(3), doc: { summary: 'Two.' }, deprecated: true },
      ],
    }))
    assert.deepEqual(groups, [
      { signatures: [sig(1), sig(2)], doc: { summary: 'One.' } },
      { signatures: [sig(3)], doc: { summary: 'Two.' }, deprecated: true },
    ])
  })

  test('the signatures of a group follow their names, and the group its documentation', () => {
    const text = renderEntry(entry('a:X#f', {
      overloads: [
        { signature: 'f(a: A, b?: B): void', doc: { summary: 'One.', params: [{ name: 'a', text: 'first.' }, { name: 'b', text: 'second.' }] } },
        { signature: 'f(b: C): R' },
        { signature: 'f(c: C): R', hidden: true },
      ],
      doc: { summary: 'One.' },
    }), 2)
    assert.equal(text, [
      '## x.f(<span class="ignore-header">a, b?</span>) {#a-x-f}',
      '`x.f(a, b?)`',
      '- `a`: `A` first.\n- `b`: `B` second.',
      '`x.f(b)`',
      '- `b`: `C`\n- returns: `R`',
      'One.',
    ].join('\n\n'))
  })

  test('an interface expanded as a list lists its fields below the parameter of its type', () => {
    const fields = [
      entry('a:Opts#prepend', { kind: 'property', signature: 'prepend?: boolean | undefined', doc: { summary: 'Prepend.' } }),
      entry('a:Opts#label', { kind: 'property', signature: 'label?: string', stability: 'experimental', doc: { summary: 'Label.' } }),
      entry('a:Opts#format', { kind: 'method', signature: 'format(value: string): string' }),
    ]
    const ctx: RenderContext = { fields: id => id === 'a:Opts' ? fields : undefined }
    const text = renderEntry(entry('a:X#on', {
      signature: 'on(name: string, options?: boolean | Opts): void',
      references: { Opts: 'a:Opts', Alias: 'a:Alias' },
      doc: {
        summary: 'Listen.',
        // The documentation of a field as a parameter overrides its summary.
        params: [{ name: 'options.label', text: 'The label of the listener.' }],
        expands: [{ id: 'a:Opts', mode: 'list', code: 'interface Opts {}' }, { id: 'a:Alias', mode: 'code', code: 'type Alias = 1' }],
      },
    }), 2, ctx)
    assert.equal(text, [
      '## x.on(<span class="ignore-header">name, options?</span>) {#a-x-on}',
      [
        '- `name`: `string`',
        '- `options`: `boolean | Opts`',
        '  - `prepend`: `boolean` Prepend.',
        '  - `label`: <Badge type="warning" text="experimental" /> `string` The label of the listener.',
        '  - `format`: `(value: string): string`',
      ].join('\n'),
      // The other expanded types follow in a code block.
      '```ts\ntype Alias = 1\n```',
      'Listen.',
    ].join('\n\n'))
  })

  test('each group has a heading, of which the outline shows the first', () => {
    const text = renderEntry(entry('a:X#f', {
      overloads: [
        { signature: 'f(a: A): void', doc: { summary: 'One.' } },
        { signature: 'f(): void', doc: { summary: 'Two.', deprecated: 'Old.' }, deprecated: true },
      ],
      doc: { summary: 'One.' },
    }), 2)
    // A group of deprecated overloads has the badge of deprecation.
    assert.equal(text, [
      '## x.f(<span class="ignore-header">a</span>) {#a-x-f}',
      '- `a`: `A`',
      'One.',
      '## x.f() <Badge type="danger" text="deprecated" /> {#a-x-f-1 .ignore-header}',
      '::: danger Deprecated\nOld.\n:::',
      'Two.',
    ].join('\n\n'))
  })
})

describe('public URL', () => {
  const title = (path: string, hash?: string) => path !== '/guide/effects' ? undefined : hash === undefined ? 'Effects' : hash === 'cleanup' ? 'Cleanup' : undefined

  test('links to pages at the public URL become links to site paths', () => {
    const text = [
      '<https://cordis.dev/guide/effects> for details',
      '[Effects](https://cordis.dev/guide/effects#cleanup)',
      '<https://cordis.dev/guide/other?x=1>',
      '<https://cordis.dev/guide/effects#cleanup> <https://cordis.dev/guide/effects#missing>',
      '<https://cordis.dev.example.com/guide> `https://cordis.dev/code`',
    ].join('\n')
    assert.equal(internalizeLinks(text, 'https://cordis.dev', title), [
      '[Effects](</guide/effects>) for details',
      '[Effects](/guide/effects#cleanup)',
      '[/guide/other](</guide/other?x=1>)',
      '[Cleanup](</guide/effects#cleanup>) [Effects](</guide/effects#missing>)',
      '<https://cordis.dev.example.com/guide> `https://cordis.dev/code`',
    ].join('\n'))
  })

  test('references to pages are internalized and rendered as breadcrumbs', () => {
    const [see] = renderDoc({ see: ['<https://cordis.dev/guide/effects>'] }, 2, false, [], {
      internalize: text => internalizeLinks(text, 'https://cordis.dev', title),
    })
    assert.equal(see, '::: see\n<Breadcrumb href="/guide/effects" />\n:::')
  })
})
