import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import type { Source } from '@cordisjs/docs-cli'
import { expandLinks } from '../../src/plugins/doc-links/index.ts'
import { MountTable } from '@cordisjs/docs-cli'
import { loadCatalogs, type CatalogEntry } from '../../src/plugins/api-docs/catalog.ts'
import { expandApiDocs, formatErrors } from '../../src/plugins/api-docs/expand.ts'
import { createApiDocs } from '../../src/plugins/api-docs/index.ts'
import { buildIndex, resolveApiLinks, type LinkContext } from '../../src/plugins/api-docs/links.ts'
import type { DocsEntry } from '@cordisjs/docs-cli'

function entry(id: string, fields: Partial<DocsEntry> = {}): DocsEntry {
  const path = id.slice(id.indexOf(':') + 1)
  return {
    id, path, module: id.slice(0, id.indexOf(':')), name: path.split(/[#.]/).pop()!,
    kind: 'method', file: 'src/index.ts', line: 1, stability: 'stable', signature: `${path}(): void`, ...fields,
  }
}

// The class whose instance members are named after `ctx` (`@instance ctx`).
const Context = entry('cordis:Context', { kind: 'class', signature: 'class Context', doc: { instance: 'ctx' } })

const root = mkdtempSync(join(tmpdir(), 'cordis-api-docs-'))
after(() => rmSync(root, { recursive: true, force: true }))

const source = (id: string): Source => ({ id, repo: `cordiverse/${id}`, branch: 'main', path: 'docs', dir: join(root, 'docs', id), mounts: new Map(), line: 1 })
const sources = [source('cordis'), source('webui')]
// Fragments are mounted at <source>/<fragment>/, so that site paths contain the source paths.
const mounts = new MountTable([['cordis', 'guide'], ['cordis', 'reference'], ['webui', 'guide']].map(([id, fragment]) => ({
  url: `/${id}/${fragment}/`, dir: `${id}/${fragment}`, source: sources.find(source => source.id === id)!, fragment, entries: [],
})))

function writeCatalog(id: string, entries: DocsEntry[] | string) {
  const dir = join(root, 'docs', id, '.release')
  mkdirSync(dir, { recursive: true })
  const text = typeof entries === 'string' ? entries : JSON.stringify({
    schema_version: 2, source_commit: '0', entries: Object.fromEntries(entries.map(e => [e.id, e])),
  })
  writeFileSync(join(dir, 'api-catalog.json'), text)
}

function context(entries: DocsEntry[], pages: Record<string, string>): LinkContext {
  const map = new Map<string, CatalogEntry>(entries.map(e => [e.id, { entry: e, source: 'cordis' }]))
  const index = buildIndex(Object.entries(pages).map(([file, source]) => ({ file, source })), map)
  return { entries: map, index, mounts }
}

describe('catalogs', () => {
  test('catalogs are merged; missing catalogs provide nothing; conflicts are reported', () => {
    writeCatalog('cordis', [entry('cordis:Context#use'), entry('cordis:Context#on')])
    writeCatalog('webui', [entry('@cordisjs/webui:WebUI'), entry('cordis:Context#on')])
    const { entries, errors } = loadCatalogs([...sources, source('other')])
    assert.deepEqual([...entries.keys()].sort(), ['@cordisjs/webui:WebUI', 'cordis:Context#on', 'cordis:Context#use'])
    assert.equal(entries.get('cordis:Context#on')!.source, 'cordis')
    assert.deepEqual(errors, ['API entry "cordis:Context#on" is provided by both source "cordis" and source "webui"'])
  })

  test('invalid catalogs are reported', () => {
    writeCatalog('cordis', '{"schema_version": 3, "entries": {}}')
    writeCatalog('webui', '{')
    const { entries, errors } = loadCatalogs(sources)
    assert.equal(entries.size, 0)
    assert.equal(errors.length, 2)
    assert.match(errors[0], /cordis\/\.release\/api-catalog\.json: unsupported schema_version 3/)
    assert.match(errors[1], /webui\/\.release\/api-catalog\.json: /)
  })

  test('catalogs of schema version 1 represent deprecation as a stability', () => {
    const members = [{ name: 'A', stability: 'deprecated' }, { name: 'B', stability: 'experimental' }]
    writeCatalog('cordis', JSON.stringify({
      schema_version: 1, source_commit: '0', entries: {
        'cordis:E': { ...entry('cordis:E', { kind: 'enum' }), stability: 'deprecated', tag: 'deprecated', members },
      },
    }))
    writeCatalog('webui', [])
    const { entries } = loadCatalogs(sources)
    const { stability, tag, deprecated, members: upgraded } = entries.get('cordis:E')!.entry
    assert.deepEqual({ stability, tag, deprecated, members: upgraded }, {
      stability: 'stable', tag: undefined, deprecated: true,
      members: [{ name: 'A', stability: 'stable', deprecated: true }, { name: 'B', stability: 'experimental' }],
    })
  })
})

describe('source links', () => {
  test('entries link to their declarations at the commit of the catalog', () => {
    const a = entry('cordis:A', { file: 'packages/core/src/a.ts', line: 3, endLine: 5 })
    const b = entry('cordis:B', { line: 7, endLine: 7 })
    writeCatalog('cordis', JSON.stringify({ schema_version: 2, source_commit: 'abc', entries: { [a.id]: a, [b.id]: b } }))
    writeCatalog('webui', [])
    const { entries } = loadCatalogs(sources)
    assert.equal(entries.get('cordis:A')!.url, 'https://github.com/cordiverse/cordis/blob/abc/packages/core/src/a.ts#L3-L5')
    assert.equal(entries.get('cordis:B')!.url, 'https://github.com/cordiverse/cordis/blob/abc/src/index.ts#L7')
    // A source without a repository provides no links.
    assert.equal(loadCatalogs(sources.map(({ id, dir }) => ({ id, dir }))).entries.get('cordis:A')!.url, undefined)
  })

  test('headings of the html target link to the sources of their entries', () => {
    const page = '::: api cordis:Context#use\n:::\n'
    const ctx = context([Context, entry('cordis:Context#use')], { 'context.md': page })
    ctx.entries.get('cordis:Context#use')!.url = 'https://github.com/cordiverse/cordis/blob/abc/src/index.ts#L1'
    const link = '<a class="api-source ignore-header" href="https://github.com/cordiverse/cordis/blob/abc/src/index.ts#L1" target="_blank" rel="noreferrer" title="View source" aria-label="View source"></a>'
    assert.equal(expandApiDocs(page, 'context.md', ctx, 'html').text.split('\n')[0], `### ctx.use() ${link} {#cordis-context-use}`)
    assert.equal(expandApiDocs(page, 'context.md', ctx, 'markdown').text.split('\n')[0], '### ctx.use() {#cordis-context-use}')
  })
})

describe('link index', () => {
  test('an entry maps to its first directive by page path, then by position', () => {
    const ctx = context([entry('cordis:A'), entry('cordis:B')], {
      'webui/guide/b.md': '::: api cordis:A\n:::\n',
      'cordis/reference/z.md': '::: api cordis:B\n:::\n\n::: api cordis:A\n:::\n::: api cordis:Unknown\n:::\n',
      'cordis/reference/y.md': '# Y\n\n```\n::: api cordis:A\n:::\n```\n',
    })
    assert.deepEqual(Object.fromEntries(ctx.index), {
      'cordis:B': { file: 'cordis/reference/z.md', line: 1, anchor: 'cordis-b' },
      'cordis:A': { file: 'cordis/reference/z.md', line: 4, anchor: 'cordis-a' },
    })
  })
})

describe('api: links', () => {
  const ctx = context([Context, entry('cordis:Context#use'), entry('cordis:Events#"a b/c"'), entry('cordis:Hidden')], {
    'cordis/reference/context.md': '::: api cordis:Context#use\n:::\n\n::: api cordis:Events#"a b/c"\n:::\n',
  })

  test('links resolve to doc: links, or to the anchor on the same page; code is untouched', () => {
    const input = [
      '[use](api:cordis:Context#use) [ev](<api:cordis:Events#"a b/c">)',
      '`[x](api:cordis:Missing)`',
      '```md\n[x](api:cordis:Missing)\n```',
      '<a href="api:cordis:Context#use">html</a>',
      '<api:cordis:Context#use>',
      '[ref]: api:cordis:Context#use',
    ].join('\n\n')
    const expected = [
      '[use](doc:cordis/reference/context.md#cordis-context-use) [ev](<doc:cordis/reference/context.md#cordis-events-a_b_c>)',
      '`[x](api:cordis:Missing)`',
      '```md\n[x](api:cordis:Missing)\n```',
      '<a href="doc:cordis/reference/context.md#cordis-context-use">html</a>',
      '[`ctx.use()`](<doc:cordis/reference/context.md#cordis-context-use>)',
      '[ref]: doc:cordis/reference/context.md#cordis-context-use',
    ].join('\n\n')
    assert.deepEqual(resolveApiLinks(input, 'webui/guide/index.md', ctx), { text: expected, errors: [] })
    assert.equal(resolveApiLinks('[use](api:cordis:Context#use)', 'cordis/reference/context.md', ctx).text, '[use](#cordis-context-use)')
  })

  test('the doc: link stage expands the result to a relative link', () => {
    const file = 'webui/guide/index.md'
    const { text } = resolveApiLinks('[use](api:cordis:Context#use)', file, ctx)
    const linkCtx = { srcDir: join(root, 'docs'), mounts }
    assert.equal(expandLinks(text, file, linkCtx), '[use](../../cordis/reference/context.md#cordis-context-use)')
  })

  test('unknown and undocumented entries are reported with their lines', () => {
    const { errors } = resolveApiLinks('[a](api:cordis:Missing)\n\n[b](api:cordis:Hidden)', 'cordis/guide/index.md', ctx)
    assert.deepEqual(errors, [
      { line: 1, message: 'unknown API entry "cordis:Missing" in "api:cordis:Missing"' },
      { line: 3, message: 'API entry "cordis:Hidden" in "api:cordis:Hidden" is not documented by any "::: api" directive' },
    ])
  })
})

describe('directive expansion', () => {
  const use = entry('cordis:Context#use', { doc: { summary: 'Use it; see [on](api:cordis:Context#on).' } })
  const on = entry('cordis:Context#on', { doc: { see: ['[`Context.off`](api:cordis:Context#off)'] } })
  const off = entry('cordis:Context#off')
  const pages = {
    'cordis/reference/context.md': '# Context\n\n::: api cordis:Context#use\nHand-written.\n:::\n\n::: api cordis:Context#on\n:::\n',
    'cordis/reference/events.md': '::: api cordis:Context#off\n:::\n',
  }
  const ctx = context([Context, use, on, off], pages)

  test('directives are replaced by the rendered entries and their bodies', () => {
    const file = 'cordis/reference/context.md'
    assert.deepEqual(expandApiDocs(pages[file], file, ctx), { errors: [], text: [
      '# Context',
      '',
      '### ctx.use() {#cordis-context-use}',
      '',
      'Use it; see [on](#cordis-context-on).',
      '',
      'Hand-written.',
      '',
      '### ctx.on() {#cordis-context-on}',
      '',
      '::: see',
      '[`Context.off`](doc:cordis/reference/events.md#cordis-context-off)',
      ':::',
      '',
    ].join('\n') })
  })

  test('invalid content is reported with its location and expanded to a fallback', () => {
    const file = 'cordis/reference/bad.md'
    const input = [
      '[x](api:cordis:Nope) <api:cordis:Nope>',
      '',
      '::: api cordis:Context#use',
      ':::',
      '',
      '::: api cordis:Context#use',
      'Repeated.',
      ':::',
      '',
      '::: api cordis:Fiber#settled',
      'Body.',
      ':::',
      '',
      '::: api cordis:Context#on',
      ':::',
    ].join('\n')
    const local = context([Context, use, on], { [file]: input })
    const { text, errors } = expandApiDocs(input, file, local)
    assert.deepEqual(formatErrors(file, errors).split('\n'), [
      'docs/cordis/reference/bad.md:1: unknown API entry "cordis:Nope" in "api:cordis:Nope"',
      'docs/cordis/reference/bad.md:1: unknown API entry "cordis:Nope" in "api:cordis:Nope"',
      'docs/cordis/reference/bad.md:6: API entry "cordis:Context#use" is already documented on line 3 of this page',
      'docs/cordis/reference/bad.md:10: unknown API entry "cordis:Fiber#settled"',
      'docs/cordis/reference/bad.md:14: in the documentation of "cordis:Context#on": unknown API entry "cordis:Context#off" in "api:cordis:Context#off"',
    ])
    assert.equal(text, [
      '[x](#cordis-nope) [`cordis:Nope`](<#cordis-nope>)',
      '',
      '### ctx.use() {#cordis-context-use}',
      '',
      'Use it; see [on](#cordis-context-on).',
      '',
      'Repeated.',
      '',
      '### fiber.settled {#cordis-fiber-settled}',
      '',
      'Body.',
      '',
      '### ctx.on() {#cordis-context-on}',
      '',
      '::: see',
      '[`Context.off`](#cordis-context-off)',
      ':::',
    ].join('\n'))
  })
})

describe('members', () => {
  const prop = (id: string, fields: Partial<DocsEntry> = {}) => entry(id, { kind: 'property', signature: `${id.split(/[#.]/).pop()}: number`, ...fields })
  const entries = [
    entry('m:Fiber', { kind: 'class', signature: 'class Fiber', doc: { summary: 'A fiber.', events: ['m:Fiber.Events'] } }),
    entry('m:Fiber.Events', { kind: 'interface', signature: 'interface Events' }),
    entry('m:Fiber.Events#update', { event: true, signature: 'update(): void' }),
    entry('m:Fiber.Events#gone', { event: true, hidden: true, signature: 'gone(): void' }),
    entry('m:Fiber#constructor', { kind: 'constructor', signature: 'constructor(ctx: Context): Fiber' }),
    prop('m:Fiber#state', { doc: { expands: [{ id: 'm:Fiber.Settled', code: 'type Settled = 1 | 2' }] } }),
    entry('m:Fiber#dispose', { signature: 'dispose(): void' }),
    prop('m:Fiber#await', { deprecated: true }),
    prop('m:Fiber#uid', { hidden: true }),
    prop('m:Fiber#Ctx'),
    entry('m:Fiber.is', { signature: 'is(value: any): boolean' }),
    prop('m:Fiber.limit'),
    entry('m:Fiber.Options', { kind: 'interface', signature: 'interface Options' }),
    entry('m:Fiber.Settled', { kind: 'type', signature: 'type Settled = 1 | 2' }),
    prop('m:Fiber.Options#timeout'),
    entry('m:State', { kind: 'enum', signature: 'enum State { A }', members: [{ name: 'A', stability: 'stable' }] }),
    entry('m:Context', { kind: 'class', signature: 'class Context', doc: { instance: 'ctx', events: ['m:Events'] } }),
    entry('m:Context#emit', { signature: 'emit(): void' }),
    entry('m:Events', { kind: 'interface', signature: 'interface Events' }),
    entry('m:Events#"a/b"', { event: true, signature: '"a/b"(): void' }),
    entry('m:Events#"x/y"', { event: true, augmented: true, signature: '"x/y"(): void' }),
    prop('m:Context#fiber'),
    prop('m:Context#timer'),
    prop('m:Context#sleep', { augmented: true }),
  ]
  const pages = {
    'cordis/reference/fiber.md': '# Fiber\n\n::: api flat m:Fiber\nNote.\n:::\n\n::: api m:Context\n:::\n',
    'cordis/reference/timer.md': '::: api m:Context#timer\n:::\n\n::: api m:State\n:::\n',
  }
  const ctx = context(entries, pages)

  test('a declaration lists the values among its members that no directive selects, except hidden and augmented ones', () => {
    assert.deepEqual(Object.fromEntries([...ctx.index].map(([id, placement]) => [id, placement.owner ?? placement.anchor])), {
      'm:Fiber': '',
      'm:Context': 'm-context',
      'm:Context#timer': 'm-context-timer',
      'm:State': 'm-state',
      'm:Fiber#constructor': 'm:Fiber',
      'm:Fiber.is': 'm:Fiber',
      'm:Fiber.limit': 'm:Fiber',
      'm:Fiber#await': 'm:Fiber',
      'm:Fiber#Ctx': 'm:Fiber',
      'm:Fiber#dispose': 'm:Fiber',
      'm:Fiber#state': 'm:Fiber',
      'm:Context#fiber': 'm:Context',
      'm:Context#emit': 'm:Context',
      // The events of the event maps of a declaration are among its members.
      'm:Fiber.Events#update': 'm:Fiber',
      'm:Events#"a/b"': 'm:Context',
      // A type is linked to the entry that expands it.
      'm:Fiber.Settled': 'm-fiber-state',
    })
    const links = resolveApiLinks('<api:m:Fiber> <api:m:Fiber#state>', 'cordis/reference/fiber.md', ctx).text
    assert.equal(links, '[`Fiber`](<#>) [`fiber.state`](<#m-fiber-state>)')
  })

  test('names in types are linked to the placed entries that they refer to', () => {
    const local = context([
      entry('m:Fiber', { kind: 'class', signature: 'class Fiber' }),
      entry('m:Fiber#ctx', { kind: 'property', signature: 'ctx: Context', references: { Context: 'm:Context' } }),
      entry('m:Fiber#run', { signature: 'run(state: State): Other', references: { State: 'm:State', Other: 'm:Other' } }),
      entry('m:Context', { kind: 'class', signature: 'class Context' }),
      entry('m:State', { kind: 'enum', signature: 'enum State { A }' }),
      entry('m:Other', { kind: 'class', signature: 'class Other' }),
    ], {
      'cordis/reference/fiber.md': '::: api m:Fiber\n:::\n\n::: api m:State\n:::\n',
      'cordis/reference/context.md': '::: api m:Context\n:::\n',
    })
    const { text, errors } = expandApiDocs('::: api m:Fiber\n:::\n\n::: api m:State\n:::\n', 'cordis/reference/fiber.md', local)
    assert.deepEqual(errors, [])
    assert.match(text, /- type: <span class="api-type" v-pre>\[Context\]\(<doc:cordis\/reference\/context\.md#m-context>\)<\/span>/)
    // `Other` is placed by no directive, so it is not a link.
    assert.match(text, /- `state`: <span class="api-type" v-pre>\[State\]\(<#m-state>\)<\/span>\n- returns: `Other`/)
  })

  test('a member of an enum is linked to its item in the members of the enum', () => {
    const { text, errors } = resolveApiLinks('[a](api:m:State.A) <api:m:State.A> [b](api:m:State.B)', 'cordis/reference/timer.md', ctx)
    assert.equal(text, '[a](#m-state.a) [`A`](<#m-state.a>) [b](#m-state.b)')
    assert.deepEqual(errors.map(error => error.message), ['unknown API entry "m:State.B" in "api:m:State.B"'])
  })

  test('a flat directive renders the members of a declaration under headings of the page', () => {
    const { text, errors } = expandApiDocs(pages['cordis/reference/fiber.md'], 'cordis/reference/fiber.md', ctx)
    assert.deepEqual(errors, [])
    const headings = text.split('\n').filter(line => line.startsWith('#') || line === 'A fiber.' || line === 'Note.')
    assert.deepEqual(headings, [
      // The page introduces the declaration, whose documentation is omitted.
      '# Fiber',
      'Note.',
      '## Constructor',
      '### new Fiber(<span class="ignore-header">ctx</span>) {#m-fiber-constructor}',
      '## Static Properties',
      '### Fiber.limit {#m-fiber.limit}',
      '## Static Methods',
      '### Fiber.is(<span class="ignore-header">value</span>) {#m-fiber.is}',
      '## Instance Properties',
      '### fiber.await <Badge type="danger" text="deprecated" /> {#m-fiber-await}',
      '### fiber.Ctx {#m-fiber-ctx}',
      '### fiber.state {#m-fiber-state}',
      '## Instance Methods',
      '### fiber.dispose() {#m-fiber-dispose}',
      '## Events',
      '### <span class="ignore-header">Event: </span>"update" {#m-fiber.events-update}',
      // Without the flat mode, properties precede methods, and methods precede events.
      '## <span class="ignore-header">Class: </span>Context {#m-context}',
      '### ctx.fiber {#m-context-fiber}',
      '### ctx.emit() {#m-context-emit}',
      '### <span class="ignore-header">Event: </span>"a/b" {#m-events-a_b}',
    ])
  })
})

describe('expanded parameters', () => {
  test('the fields of an expanded parameter type omit hidden members', () => {
    const page = '::: api m:on\n:::\n'
    const ctx = context([
      entry('m:on', {
        kind: 'function', signature: 'function on(options?: Options): void', references: { Options: 'm:Options' },
        doc: { expands: [{ id: 'm:Options', mode: 'list', code: 'interface Options {}' }] },
      }),
      entry('m:Options', { kind: 'interface', signature: 'interface Options' }),
      entry('m:Options#prepend', { kind: 'property', signature: 'prepend?: boolean | undefined' }),
      entry('m:Options#global', { kind: 'property', hidden: true, signature: 'global?: boolean | undefined' }),
    ], { 'on.md': page })
    const { text, errors } = expandApiDocs(page, 'on.md', ctx)
    assert.deepEqual(errors, [])
    assert.match(text, /- `options`: `Options`\n  - `prepend`: `boolean`\n/)
    assert.doesNotMatch(text, /global|```/)
  })
})

describe('expansion modes', () => {
  const options = [
    entry('m:Options', { kind: 'interface', signature: 'interface Options', doc: { summary: 'Options.' } }),
    entry('m:Options#label', { kind: 'property', signature: 'label?: string | undefined', doc: { summary: 'The label.' } }),
  ]
  const section = { id: 'm:Options', mode: 'section' as const, code: 'interface Options {}' }

  test('an interface expanded as a section follows the entry that places it, which other entries link to', () => {
    const page = '::: api m:Emitter\n:::\n\n::: api m:other\n:::\n'
    const ctx = context([
      ...options,
      entry('m:Emitter', { kind: 'class', signature: 'class Emitter' }),
      entry('m:Emitter#constructor', {
        kind: 'constructor', signature: 'constructor(options?: Options): Emitter', references: { Options: 'm:Options' },
        doc: { expands: [section] },
      }),
      entry('m:other', {
        kind: 'function', signature: 'function other(options: Options): void', references: { Options: 'm:Options' },
        doc: { expands: [section] },
      }),
    ], { 'emitter.md': page })
    const { text, errors } = expandApiDocs(page, 'emitter.md', ctx)
    assert.deepEqual(errors, [])
    assert.deepEqual(text.split('\n').filter(line => line.startsWith('#') || line.includes('Options')), [
      '## <span class="ignore-header">Class: </span>Emitter {#m-emitter}',
      '### new Emitter(<span class="ignore-header">options?</span>) {#m-emitter-constructor}',
      // The type links to the heading of its section.
      '- `options`: <span class="api-type" v-pre>[Options](<#m-options>)</span>',
      '### <span class="ignore-header">Interface: </span>Options {#m-options}',
      'Options.',
      '#### options.label {#m-options-label}',
      '## other(<span class="ignore-header">options</span>) {#m-other}',
      '- `options`: <span class="api-type" v-pre>[Options](<#m-options>)</span>',
    ])
  })

  test('a code directive shows a type alias as code, together with the types it expands as code', () => {
    const page = '::: api code m:Component\n:::\n\n::: api code m:Options\n:::\n'
    const ctx = context([
      ...options,
      entry('m:Component', {
        kind: 'type', signature: 'namespace\ntype Component<T = any> = Component.Function<T> | Component.Constructor<T> | Component.Object<T>;',
        doc: { summary: 'A component.', expands: [{ id: 'm:Options', mode: 'code', code: 'interface Options {}' }] },
      }),
    ], { 'component.md': page })
    const { text, errors } = expandApiDocs(page, 'component.md', ctx)
    assert.deepEqual(errors.map(error => error.message), ['"::: api code" shows a type alias, but "m:Options" is a interface'])
    assert.equal(text.split('\n\n## ')[0], [
      '## <span class="ignore-header">Type: </span>Component {#m-component}',
      '',
      '```ts',
      'type Component<T = any> =',
      '  | Component.Function<T>',
      '  | Component.Constructor<T>',
      '  | Component.Object<T>',
      '',
      'interface Options {}',
      '```',
      '',
      'A component.',
    ].join('\n'))
  })

  test('a section is an h3, with its members as h4, at any level of the entry that places it', () => {
    const page = '::: api m:other\n:::\n'
    const ctx = context([
      ...options,
      entry('m:other', {
        kind: 'function', signature: 'function other(options: Options): void', references: { Options: 'm:Options' },
        doc: { expands: [section] },
      }),
    ], { 'other.md': page })
    const { text } = expandApiDocs(page, 'other.md', ctx)
    assert.deepEqual(text.split('\n').filter(line => line.startsWith('#')), [
      '## other(<span class="ignore-header">options</span>) {#m-other}',
      '### <span class="ignore-header">Interface: </span>Options {#m-options}',
      '#### options.label {#m-options-label}',
    ])
  })

  test('a type with its own @expand is expanded where it is referred to, unless prevented', () => {
    const page = '::: api m:run\n:::\n\n::: api m:stop\n:::\n'
    const expand = { id: 'm:Options', mode: 'list' as const, code: 'interface Options {}' }
    const ctx = context([
      { ...options[0], doc: { expand } },
      options[1],
      entry('m:run', { kind: 'function', signature: 'function run(options?: Options): void', references: { Options: 'm:Options' } }),
      entry('m:stop', {
        kind: 'function', signature: 'function stop(options?: Options): void', references: { Options: 'm:Options' },
        doc: { preventExpands: ['m:Options'] },
      }),
    ], { 'run.md': page })
    const { text } = expandApiDocs(page, 'run.md', ctx)
    assert.match(text, /## run\(.*\n\n- `options`: `Options`\n  - `label`: `string` The label\./)
    // The prevented expansion links to the expansion of the first entry.
    assert.match(text, /## stop\(.*\n\n- `options`: <span class="api-type" v-pre>\[Options\]\(<#m-run>\)<\/span>\n/)
  })
})

describe('mixins', () => {
  const entries = [
    entry('m:Context', { kind: 'class', signature: 'class Context', doc: { instance: 'ctx' } }),
    entry('m:Context#sleep', { signature: 'sleep(ms: number): void', augmented: true, origin: 'm:Timer#sleep', doc: { summary: 'Sleep.' } }),
    entry('m:Context#"std:timer"', { kind: 'property', signature: '"std:timer": Timer', augmented: true, doc: { rename: 'std.timer' } }),
    entry('m:Timer', { kind: 'class', signature: 'class Timer' }),
    entry('m:Timer#sleep', { signature: 'sleep(ms: number): void', doc: { summary: 'Sleep.' } }),
    entry('m:Timer#wait', { signature: 'wait(): void' }),
  ]

  test('an entry with a placed mixin links to it instead of repeating its documentation', () => {
    const page = '::: api m:Timer\n:::\n\n::: api m:Context#sleep\n:::\n\n::: api m:Context#"std:timer"\n:::\n'
    const ctx = context(entries, { 'timer.md': page })
    const { text, errors } = expandApiDocs(page, 'timer.md', ctx)
    assert.deepEqual(errors, [])
    assert.match(text, /### timer\.sleep\(<span class="ignore-header">ms<\/span>\) \{#m-timer-sleep\}\n\n::: see\n\[`ctx\.sleep\(\)`\]\(<#m-context-sleep>\)\n:::\n/)
    assert.match(text, /### ctx\.sleep\(<span class="ignore-header">ms<\/span>\) \{#m-context-sleep\}\n\n- `ms`: `number`\n\nSleep\./)
    // `@rename` changes the name, but not the anchor.
    assert.match(text, /### ctx\.std\.timer \{#m-context-std_timer\}/)
  })

  test('each signature group of an entry links to the corresponding group of its mixin', () => {
    const overloads = [
      { signature: 'wait(callback: () => void, delay: number): void', doc: { summary: 'Call.' } },
      { signature: 'wait(delay: number): Promise<void>', doc: { summary: 'Resolve.' } },
    ]
    const signature = overloads.map(overload => overload.signature).join('\n')
    const local = context([
      ...entries.filter(item => item.id !== 'm:Timer#wait'),
      entry('m:Timer#wait', { signature, overloads }),
      entry('m:Context#wait', { signature, overloads, augmented: true, origin: 'm:Timer#wait' }),
    ], { 'timer.md': '::: api m:Timer\n:::\n', 'context.md': '::: api m:Context#wait\n:::\n' })
    const { text, errors } = expandApiDocs('::: api m:Timer\n:::\n', 'timer.md', local)
    assert.deepEqual(errors, [])
    assert.ok(text.includes([
      '### timer.wait(<span class="ignore-header">callback, delay</span>) {#m-timer-wait}',
      '::: see\n[`ctx.wait(callback, delay)`](<doc:site/context.md#m-context-wait>)\n:::',
      '### timer.wait(<span class="ignore-header">delay</span>) {#m-timer-wait-1 .ignore-header}',
      '::: see\n[`ctx.wait(delay)`](<doc:site/context.md#m-context-wait-1>)\n:::',
    ].join('\n\n')), text)
  })

  test('an entry whose mixins are not placed is documented', () => {
    const page = '::: api m:Timer\n:::\n'
    const { text } = expandApiDocs(page, 'timer.md', context(entries, { 'timer.md': page }))
    assert.match(text, /### timer\.sleep\(<span class="ignore-header">ms<\/span>\) \{#m-timer-sleep\}\n\n- `ms`: `number`\n\nSleep\./)
  })
})

describe('createApiDocs', () => {
  test('the transform uses the catalogs and pages passed to `load`', () => {
    writeCatalog('cordis', [entry('cordis:Context#use')])
    writeCatalog('webui', [])
    mkdirSync(join(root, 'docs/cordis/reference'), { recursive: true })
    writeFileSync(join(root, 'docs/cordis/reference/context.md'), '::: api cordis:Context#use\n:::\n')
    const api = createApiDocs({ srcDir: join(root, 'docs'), sources, mounts })
    const run = () => api.transform.transform('[use](api:cordis:Context#use)', { file: 'site/index.md', target: 'html' })
    assert.throws(run, /before the catalogs are loaded/)
    assert.deepEqual(api.load(['cordis/reference/context.md', 'site/index.md']), [])
    assert.equal(run(), '[use](doc:cordis/reference/context.md#cordis-context-use)')
    // Without a dev server, invalid content is an error.
    assert.throws(() => api.transform.transform('::: api cordis:Nope\n:::', { file: 'site/index.md', target: 'html' }),
      /^Error: docs\/site\/index\.md:1: unknown API entry "cordis:Nope"$/)
  })
})
