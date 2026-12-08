import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build, createServer } from 'vitepress'

// The workspace root, whose node_modules resolve the dependencies of the fixture config.
const repo = fileURLToPath(new URL('../../../..', import.meta.url))
const pkg = fileURLToPath(new URL('../..', import.meta.url))

const files: Record<string, string> = {
  'site.yaml': [
    'sources:',
    '  cordis: { repo: cordiverse/cordis, path: docs, mounts: { guide: /guide/cordis/ } }',
    'nav:',
    '  - { text: Guide, link: /guide/cordis/ }',
    'sidebar:',
    '  /guide/cordis/: cordis:guide',
    '',
  ].join('\n'),
  'docs/index.md': '# Home\n\nSee the [guide](doc:cordis/guide/index.md).\n',
  '.sources/cordis/docs.yaml': 'sidebar:\n  guide:\n    - index.md\n    - start/index.md\n',
  '.sources/cordis/guide/index.md': [
    '---',
    'description: Guide of the fixture',
    '---',
    '',
    '# Guide',
    '',
    '<llm-only>',
    'Read [the start](./start/) first.',
    '</llm-only>',
    '',
    '<llm-exclude>',
    'Only in HTML.',
    '</llm-exclude>',
    '',
    '[Home](doc:site/index.md)',
    '',
  ].join('\n'),
  '.sources/cordis/guide/start/index.md': '# Start\n\n[Guide](../)\n\n```md\n<llm-only>kept</llm-only>\n```\n',
}

const routes = ['index.md', 'guide/cordis/index.md', 'guide/cordis/start/index.md']

test('the dev server serves the Markdown output of the build', { timeout: 120_000 }, async () => {
  // Inside the repository, so that the fixture config resolves the site's dependencies.
  mkdirSync(join(repo, '.temp'), { recursive: true })
  const root = mkdtempSync(join(repo, '.temp/page-markdown-'))
  // The dependency optimizer may write to its cache after the server is closed.
  const cacheDir = mkdtempSync(join(tmpdir(), 'cordis-docs-cache-'))
  try {
    for (const [path, content] of Object.entries({
      ...files,
      '.vitepress/config.ts': [
        `import { defineSite } from ${JSON.stringify(join(pkg, 'src/index.ts'))}`,
        `export default { ...defineSite(${JSON.stringify(root)}), cacheDir: ${JSON.stringify(cacheDir)} }`,
      ].join('\n'),
      '.vitepress/theme/index.ts': `export { default } from ${JSON.stringify(join(pkg, 'client/index.ts'))}\n`,
    })) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), content)
    }

    await build(root)
    const built = Object.fromEntries(routes.map(route => [route, readFileSync(join(root, '.vitepress/dist', route), 'utf8')]))

    const server = await createServer(root, { port: 0 })
    try {
      await server.listen()
      const { port } = server.httpServer!.address() as AddressInfo
      for (const route of routes) {
        const response = await fetch(`http://localhost:${port}/${route}`)
        assert.equal(response.headers.get('content-type'), 'text/markdown; charset=utf-8', route)
        assert.equal(await response.text(), built[route], route)
      }
    } finally {
      await server.close()
    }

    const guide = built['guide/cordis/index.md']
    assert(guide.startsWith('---\ndescription: "Guide of the fixture"\nurl: /guide/cordis/index.md\n---\n'))
    assert(guide.includes('Read [the start](./start/index.md) first.'))
    assert(guide.includes('[Home](../../index.md)'))
    assert(!guide.includes('Only in HTML.'))
    const html = readFileSync(join(root, '.vitepress/dist/guide/cordis/index.html'), 'utf8')
    assert(html.includes('Only in HTML.') && !html.includes('Read the start'))
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(cacheDir, { recursive: true, force: true })
    try {
      rmdirSync(join(repo, '.temp'))
    } catch {}
  }
})
