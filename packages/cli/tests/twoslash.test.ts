import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, afterEach, beforeEach, describe, test } from 'node:test'
import { watchTwoslash } from '../src/check.ts'
import { main } from '../src/cli.ts'
import { collectBlocks, extractBlocks } from '../src/twoslash/generate.ts'
import { digest, normalize } from '../src/twoslash/hash.ts'

const F = '```'
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
// The TypeScript package of this repository, which fixture repositories install as their own.
const typescript = dirname(createRequire(import.meta.url).resolve('typescript/package.json'))
const tempDirs: string[] = []

after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true })
})

function git(cwd: string, args: string[]) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' },
  }).trim()
}

/**
 * Creates a committed Git repository with the package `foo`, whose module specifier resolves to
 * its sources through the `paths` of the root `tsconfig.json`, the given files and an installed TypeScript.
 */
function createFixtureRepo(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'docs-cli-'))
  tempDirs.push(dir)
  const all: Record<string, string> = {
    'package.json': JSON.stringify({ private: true, type: 'module', workspaces: ['packages/*'] }),
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        target: 'es2024',
        module: 'nodenext',
        moduleResolution: 'nodenext',
        strict: true,
        paths: { foo: ['./packages/foo/src/index.ts'] },
      },
    }),
    'packages/foo/package.json': JSON.stringify({ name: 'foo', type: 'module', exports: { '.': { types: './lib/index.d.ts' } } }),
    'packages/foo/src/index.ts': SOURCE,
    'docs/docs.yaml': 'sidebar:\n  guide:\n    - index.md\n',
    ...files,
  }
  for (const [path, content] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  git(dir, ['init', '-b', 'main'])
  git(dir, ['add', '.'])
  git(dir, ['commit', '-m', 'init'])
  mkdirSync(join(dir, 'node_modules'), { recursive: true })
  symlinkSync(typescript, join(dir, 'node_modules/typescript'), 'junction')
  return dir
}

const SOURCE = `
/** Greet someone. */
export function greet(name: string): string {
  return 'Hello, ' + name
}

/** The version. */
export const version = 1
`

/** The API catalog of `foo`, as written by `api-catalog build`. */
const CATALOG = JSON.stringify({
  schema_version: 2,
  source_commit: '0',
  entries: {
    'foo:version': {
      id: 'foo:version', module: 'foo', path: 'version', name: 'version', kind: 'variable',
      file: 'packages/foo/src/index.ts', line: 8, stability: 'stable', signature: 'const version: 1',
      doc: { examples: [`${F}ts twoslash\nimport { version } from 'foo'\nconst major: number = version\n${F}`] },
    },
  },
})

/**
 * Captures the lines written to the console by a command, in the plain format used outside
 * GitHub Actions.
 */
let output: string[] = []
const original = { error: console.error, log: console.log }
const githubActions = process.env.GITHUB_ACTIONS
beforeEach(() => {
  output = []
  console.error = console.log = (line: string) => void output.push(line)
  delete process.env.GITHUB_ACTIONS
})
afterEach(() => {
  Object.assign(console, original)
  if (githubActions !== undefined) process.env.GITHUB_ACTIONS = githubActions
})

describe('blocks', () => {
  test('ts blocks with the twoslash flag are selected, including blocks in containers and lists', async () => {
    const source = [
      '---',
      'title: Guide',
      '---',
      '',
      `${F}ts twoslash`,
      'const a = 1',
      F,
      '',
      `${F}ts`,
      'const b = 2',
      F,
      '',
      `${F}typescript twoslash no-twoslash`,
      'const c = 3',
      F,
      '',
      '::: tip',
      `${F}tsx twoslash`,
      'const d = 4',
      F,
      ':::',
      '',
      '- item',
      '',
      `  ${F}typescript twoslash`,
      '  const e = 5',
      `  ${F}`,
      '',
      `${F}js twoslash`,
      'const f = 6',
      F,
    ].join('\n')
    assert.deepEqual(await extractBlocks(source), [
      { line: 5, lang: 'ts', code: 'const a = 1\n' },
      { line: 18, lang: 'tsx', code: 'const d = 4\n' },
      { line: 25, lang: 'ts', code: 'const e = 5\n' },
    ])
    assert.deepEqual((await extractBlocks(source, true)).map(block => block.line), [5, 9, 13, 18, 25])
  })

  test('blocks are collected from the content directory and the examples of the catalog', async () => {
    const root = createFixtureRepo({
      'docs/guide/index.md': `# Guide\n\n${F}ts twoslash\nconst a = 1\n${F}\n`,
      'docs/.release/ignored.md': `${F}ts twoslash\nconst b = 1\n${F}\n`,
      'docs/node_modules/ignored.md': `${F}ts twoslash\nconst c = 1\n${F}\n`,
    })
    const entries = [{
      id: 'foo:greet', module: 'foo', path: 'greet', name: 'greet', kind: 'function' as const,
      file: 'packages/foo/src/index.ts', line: 3, stability: 'stable' as const, signature: 'greet(): void',
      doc: { examples: [`${F}ts twoslash\nconst d = 1\n${F}`, `${F}ts\nconst e = 1\n${F}`] },
      overloads: [{ signature: 'greet(): void' }, { signature: 'greet(a): void', doc: { examples: [`${F}ts twoslash\nconst f = 1\n${F}`] } }],
    }]
    assert.deepEqual(await collectBlocks(root, 'docs', entries), [
      { file: 'docs/guide/index.md', line: 3, lang: 'ts', code: 'const a = 1\n' },
      { file: 'packages/foo/src/index.ts', line: 3, example: { entry: 'foo:greet', index: 1 }, lang: 'ts', code: 'const d = 1\n' },
      { file: 'packages/foo/src/index.ts', line: 3, example: { entry: 'foo:greet', index: 1, overload: 2 }, lang: 'ts', code: 'const f = 1\n' },
    ])
  })

  test('the code is hashed with CRLF converted to LF and trailing whitespace removed', () => {
    assert.equal(normalize('a\r\nb  \n\n'), 'a\nb')
    assert.equal(digest('a\r\nb  \n\n'), sha256('a\nb'))
  })
})

describe('twoslash', () => {
  test('the Twoslash results of the content and the catalog examples are written by digest', async () => {
    const guide = [
      `${F}ts twoslash`,
      `import { greet } from 'foo'`,
      `const message = greet('world')`,
      '//    ^?',
      F,
      '',
      `${F}ts twoslash`,
      '// @errors: 2322',
      'const count: number = "one"',
      F,
      '',
      `${F}ts`,
      'const ignored: number = "one"',
      F,
    ].join('\n')
    const root = createFixtureRepo({ 'docs/guide/index.md': guide, 'docs/.release/api-catalog.json': CATALOG })
    assert.equal(await main(['twoslash', '--path', 'docs', '--root', root]), 0, output.join('\n'))
    const result = JSON.parse(readFileSync(join(root, 'docs/.release/twoslash.json'), 'utf8'))
    assert.equal(result.schema_version, 1)
    assert.equal(result.source_commit, git(root, ['rev-parse', 'HEAD']))

    const query = `import { greet } from 'foo'\nconst message = greet('world')\n//    ^?`
    const errors = '// @errors: 2322\nconst count: number = "one"'
    const example = `import { version } from 'foo'\nconst major: number = version`
    assert.deepEqual(Object.keys(result.blocks), [digest(query), digest(errors), digest(example)].sort())

    const queried = result.blocks[digest(query)]
    assert.equal(queried.code.trimEnd(), `import { greet } from 'foo'\nconst message = greet('world')`)
    assert.deepEqual(queried.meta, { extension: 'ts' })
    assert(queried.nodes.some((node: any) => node.type === 'query' && node.target === 'message' && node.text === 'const message: string'))
    assert(queried.nodes.some((node: any) => node.type === 'hover' && node.target === 'greet' && node.docs === 'Greet someone.'))
    assert(result.blocks[digest(errors)].nodes.some((node: any) => node.type === 'error' && node.code === 2322))
    assert(result.blocks[digest(example)].nodes.some((node: any) => node.type === 'hover' && node.target === 'version' && node.text === '(alias) const version: 1\nimport version'))
  })

  test('a block with unexpected errors fails without writing the results', async () => {
    const guide = ['# Guide', '', `${F}ts twoslash`, 'const ok = 1', 'const count: number = "one"', F].join('\n')
    const root = createFixtureRepo({ 'docs/guide/index.md': guide })
    assert.equal(await main(['twoslash', '--path', 'docs', '--root', root]), 1)
    assert(!existsSync(join(root, 'docs/.release/twoslash.json')))
    assert(output.some(line => /^docs\/guide\/index\.md:5:7: TS2322: /.test(line)), output.join('\n'))
  })

  test('every ts block is reported with --all without writing files', async () => {
    const guide = [`${F}ts`, 'const ok = 1', F, '', `${F}ts`, 'const count: number = "one"', F].join('\n')
    const root = createFixtureRepo({ 'docs/guide/index.md': guide })
    assert.equal(await main(['twoslash', '--path', 'docs', '--root', root, '--all']), 1)
    assert(!existsSync(join(root, 'docs/.release')))
    assert(output.some(line => /^docs\/guide\/index\.md:6:7: TS2322: /.test(line)), output.join('\n'))
    assert.equal(output.at(-1), 'Twoslash: 2 block(s) (2 distinct), 1 passed, 1 failed.')
  })
})

/** Waits until the Twoslash data of the fixture satisfies a predicate, and returns it. */
async function waitForData(root: string, predicate: (data: any) => boolean) {
  const file = join(root, 'docs/.release/twoslash.json')
  for (let start = Date.now(); Date.now() - start < 20000; await new Promise(resolve => setTimeout(resolve, 50))) {
    const data = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
    if (data && predicate(data)) return data
  }
  throw new Error(`timed out waiting for ${file}`)
}

describe('twoslash --watch', () => {
  test('the results follow changes of the pages and of the types', async () => {
    const query = `import { greet } from 'foo'\nconst message = greet('world')\n//    ^?`
    const broken = 'const count: number = "one"'
    const guide = (...codes: string[]) => codes.map(code => `${F}ts twoslash\n${code}\n${F}`).join('\n\n')
    const root = createFixtureRepo({ 'docs/guide/index.md': guide(query, broken) })
    const warnings: string[] = []
    const watcher = await watchTwoslash({ root, path: 'docs', info: () => {}, warn: message => warnings.push(message) })
    try {
      // A failing block does not prevent the results of the others.
      let data = await waitForData(root, () => true)
      assert.deepEqual(Object.keys(data.blocks), [digest(query)])
      assert.deepEqual(Object.keys(data.failures), [digest(broken)])
      assert.match(data.failures[digest(broken)][0].text, /^TS2322: /)
      assert(warnings.some(line => /^docs\/guide\/index\.md:\d+:7: TS2322: /.test(line)), warnings.join('\n'))

      const fixed = 'const count: number = 1'
      writeFileSync(join(root, 'docs/guide/index.md'), guide(query, fixed))
      data = await waitForData(root, data => !data.failures)
      assert.deepEqual(Object.keys(data.blocks), [digest(query), digest(fixed)].sort())

      // A change of the types recompiles the blocks whose code is unchanged.
      writeFileSync(join(root, 'packages/foo/src/index.ts'), SOURCE.replace('name: string): string', 'name: string): number'))
      data = await waitForData(root, data => data.blocks[digest(query)].nodes.some((node: any) => node.type === 'query' && node.text === 'const message: number'))
    } finally {
      await watcher.close()
    }
  })

  test('a repository without TypeScript is rejected without writing the results', async () => {
    const root = createFixtureRepo({ 'docs/guide/index.md': `${F}ts twoslash\nconst a = 1\n${F}\n` })
    rmSync(join(root, 'node_modules'), { recursive: true })
    await assert.rejects(watchTwoslash({ root, path: 'docs' }), /typescript/)
    assert(!existsSync(join(root, 'docs/.release')))
  })
})

describe('check', () => {
  test('docs.yaml must list every page of each fragment', async () => {
    const root = createFixtureRepo({
      'docs/guide/index.md': '# Guide\n',
      'docs/guide/extra.md': '# Extra\n',
      'docs/docs.yaml': 'sidebar:\n  guide:\n    - index.md\n    - gone.md\n',
    })
    assert.equal(await main(['check', '--path', 'docs', '--root', root]), 1)
    assert.deepEqual(output, [
      'docs/docs.yaml:4: guide/gone.md does not exist',
      'docs/docs.yaml:2: guide/extra.md is not listed in fragment "guide"',
    ])
  })

  test('a missing docs.yaml is an error', async () => {
    const root = createFixtureRepo({ 'docs/docs.yaml': '' })
    rmSync(join(root, 'docs/docs.yaml'))
    assert.equal(await main(['check', '--path', 'docs', '--root', root]), 1)
    assert.match(output[0], /^docs\/docs\.yaml: missing/)
  })
})
