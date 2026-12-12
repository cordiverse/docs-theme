import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import type { TwoslashShikiReturn } from '@shikijs/twoslash/core'
import { createTwoslasher } from 'twoslash'
import { createMarkdownRenderer, disposeMdItInstance, type MarkdownRenderer } from 'vitepress'
import type { Source } from '@cordisjs/docs-cli'
import { createApiDocs } from '../../src/plugins/api-docs/index.ts'
import { MountTable } from '@cordisjs/docs-cli'
import { SourcePipeline } from '../../src/plugins/source-transforms/index.ts'
import { popupDocs, validateResult } from '../../src/plugins/twoslash/data.ts'
import { createTwoslash } from '../../src/plugins/twoslash/index.ts'
import { digest, normalize, selectedLanguage } from '../../src/plugins/twoslash/source.ts'

const twoslasher = createTwoslasher()

/** Runs Twoslash as the generator does and serializes the result. */
function generate(code: string): TwoslashShikiReturn {
  return JSON.parse(JSON.stringify(twoslasher(normalize(code), 'ts')))
}

const root = mkdtempSync(join(tmpdir(), 'cordis-twoslash-'))
const srcDir = join(root, 'docs')
after(() => rmSync(root, { recursive: true, force: true }))

// The content directory of each source is docs/<id>, mounted there as its fragment "pages".
const source = (id: string): Source => ({ id, repo: `cordiverse/${id}`, branch: 'main', path: 'docs', dir: join(srcDir, id), mounts: new Map(), line: 1 })
const sources = [source('cordis'), source('webui'), source('empty')]
const mounts = new MountTable(sources.map(source => ({
  url: `/${source.id}/`, dir: source.id, source, fragment: 'pages', entries: [],
})))

function writeData(id: string, blocks: Record<string, TwoslashShikiReturn>, failures?: Record<string, unknown>) {
  mkdirSync(join(srcDir, id, '.release'), { recursive: true })
  writeFileSync(join(srcDir, id, '.release/twoslash.json'), JSON.stringify({ schema_version: 1, source_commit: '0'.repeat(40), blocks, failures }))
}

const env = (file: string) => ({ path: join(srcDir, file), relativePath: file, realPath: join(srcDir, file) })

describe('fence selection', () => {
  test('only fences of supported languages with the twoslash flag are selected', () => {
    assert.equal(selectedLanguage('ts twoslash'), 'ts')
    assert.equal(selectedLanguage('typescript {1} twoslash [a.ts]'), 'ts')
    assert.equal(selectedLanguage('ts'), undefined)
    assert.equal(selectedLanguage('ts twoslash no-twoslash'), undefined)
    assert.equal(selectedLanguage('ts notwoslash'), undefined)
    assert.equal(selectedLanguage('rust twoslash'), undefined)
  })

  test('hashes ignore line endings and trailing whitespace', () => {
    assert.equal(digest('a\r\nb\n\n'), digest('a\nb'))
    assert.notEqual(digest('a\nb'), digest('a\n b'))
  })
})

describe('results', () => {
  test('generated results are valid; inconsistent results are rejected', () => {
    const result = generate('const value = 1\n//    ^?')
    validateResult(result, 'ts')
    assert.throws(() => validateResult(result, 'js'), /language "ts", expected "js"/)
    const [node] = result.nodes
    assert.throws(() => validateResult({ ...result, nodes: [{ ...node, start: node.start + 1 }] }, 'ts'), /invalid position/)
    assert.throws(() => validateResult({ ...result, nodes: [{ ...node, target: 'other' } as typeof node] }, 'ts'), /does not match/)
    assert.throws(() => validateResult({ ...result, nodes: [{ ...node, type: 'unknown' } as any] }, 'ts'), /unknown Twoslash node type/)
  })

  test('JSDoc links in popup documentation become their labels, or their targets as code', () => {
    // Twoslash joins the documentation parts with line breaks.
    const parts = ['Running (', '{@link ', 'FiberState.LOADING', '`LOADING`', '}', ' or ', '{@link ', 'FiberState.ACTIVE', '}', '), see ', '{@linkcode ', 'Fiber.isReady', 'ready', '}', '.\nNext line.']
    assert.equal(popupDocs(parts.join('\n')), 'Running (`LOADING` or `FiberState.ACTIVE`), see ready.\nNext line.')
    // An unresolved target and its label share one part.
    assert.equal(popupDocs(['Use ', '{@link ', 'Context#effect effect', '}', ' or ', '{@link ', 'Context#use ', '}', '.'].join('\n')), 'Use effect or `Context#use`.')
  })

  test('popup documentation only highlights loaded languages', () => {
    assert.equal(popupDocs('```js\nx\n```\n\n```sh\n$ x\n```\n\n- a\n  ```typescript {1}\n  y\n  ```'),
      '```ts\nx\n```\n\n```text\n$ x\n```\n\n- a\n  ```ts\n  y\n  ```')
  })
})

describe('rendering', () => {
  const code = '// ---cut---\nconst value = "{{x}} <div>"\n//    ^?'
  const fence = `\`\`\`ts twoslash\n${code}\n\`\`\``
  const example = 'const answer = 42\n//    ^?'
  const broken = 'const count: number = "one"'
  let md: MarkdownRenderer
  let twoslash: ReturnType<typeof createTwoslash>

  before(async () => {
    const result = generate(code)
    // Distinct results for the same code show that each page uses the data of its own source.
    writeData('cordis', { [digest(code)]: result, [digest(example)]: generate(example) })
    writeData('webui', { [digest(code)]: { ...result, nodes: result.nodes.map(node => ({ ...node, text: 'const value: "webui"' })) } }, {
      [digest(broken)]: [{ position: { line: 1, column: 7 }, text: "TS2322: Type 'string' is not assignable to type 'number'." }],
    })

    // A fence generated by `::: api` from an `@example` is hashed after the transforms.
    const entry = {
      id: 'cordis:answer', module: 'cordis', path: 'answer', name: 'answer', kind: 'variable', file: 'a.ts', line: 1,
      stability: 'stable', signature: 'const answer: 42', doc: { examples: [`\`\`\`ts twoslash\n${example}\n\`\`\``] },
    }
    mkdirSync(join(srcDir, 'cordis/.release'), { recursive: true })
    writeFileSync(join(srcDir, 'cordis/.release/api-catalog.json'), JSON.stringify({ schema_version: 1, source_commit: '0', entries: { [entry.id]: entry } }))
    const apiDocs = createApiDocs({ srcDir, sources, mounts })
    apiDocs.load([])
    const pipeline = new SourcePipeline({ srcDir })
    pipeline.register(apiDocs.transform)

    twoslash = createTwoslash({ srcDir, sources, mounts })
    md = await createMarkdownRenderer(srcDir, {
      codeTransformers: [twoslash.transformer],
      config(md) {
        pipeline.markdown(md)
        twoslash.markdown(md)
      },
    })
  })
  after(() => disposeMdItInstance())

  test('fences render precomputed results of their own source, also when rendered concurrently', async () => {
    const [a, b] = await Promise.all(['cordis/a.md', 'webui/b.md'].map(file => md.renderAsync(fence, env(file))))
    assert.match(a, /twoslash-query/)
    assert.match(a, /class="twoslash-popup-code">.*&#123;&#123;x\}\} (?:&lt;|&#x3C;)div/)
    assert.match(b, /webui/)
    assert.doesNotMatch(a, /webui/)
    assert.doesNotMatch(a, /---cut---|\^\?/)
    // Literal braces cannot become Vue template expressions.
    assert.doesNotMatch(a, /\{\{x/)
  })

  test('fences generated by directives are rendered with Twoslash', async () => {
    const html = await md.renderAsync('::: api cordis:answer\n:::\n', env('cordis/reference.md'))
    assert.match(html, /twoslash-query/)
  })

  test('fences without the flag are left to plain highlighting', async () => {
    const html = await md.renderAsync('```ts\nconst x = 1\n```\n\n```ts twoslash notwoslash\nconst y = 1\n```', env('empty/a.md'))
    assert.doesNotMatch(html, /twoslash/)
  })

  test('missing and stale metadata fail with the location of the fence', async () => {
    const page = `---\ntitle: x\n---\n\n${fence.replace('value', 'changed')}`
    await assert.rejects(md.renderAsync(page, env('cordis/a.md')), /^Error: docs\/cordis\/a\.md:5: stale Twoslash metadata of source "cordis"/)
    await assert.rejects(md.renderAsync(fence, env('empty/a.md')), /docs\/empty\/a\.md:1: missing .*empty\/\.release\/twoslash\.json/)
    await assert.rejects(md.renderAsync(fence, env('site/index.md')), /docs\/site\/index\.md:1: pages outside the sources/)
  })

  test('failing blocks are reported with their diagnostics', async () => {
    await assert.rejects(md.renderAsync(`\`\`\`ts twoslash\n${broken}\n\`\`\``, env('webui/a.md')), /^Error: docs\/webui\/a\.md:1: Twoslash failed \(line 1:7: TS2322: /)
  })

  test('in dev, fences without metadata are highlighted without Twoslash and reported', async () => {
    const warnings: string[] = []
    const plugin = twoslash.plugin() as any
    plugin.configResolved({ command: 'serve', vitepress: { logger: { warn: (message: string) => warnings.push(message) } } })
    try {
      const html = await md.renderAsync(fence, env('empty/a.md'))
      assert.doesNotMatch(html, /twoslash-query/)
      assert.match(html, /<pre class="shiki/)
      assert.equal(warnings.length, 1)
      assert.match(warnings[0], /^docs\/empty\/a\.md:1: missing .*; rendered without Twoslash$/)
    } finally {
      plugin.configResolved({ command: 'build' })
    }
  })
})
