import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolvePageFile, resolveSourceFile } from '../../src/plugins/open-in-vscode/index.ts'

/** Creates a site whose source directory contains one page and one other file. */
function createSite() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'docs-theme-open-in-vscode-')))
  const srcDir = join(root, 'docs')
  mkdirSync(join(srcDir, 'guide'), { recursive: true })
  writeFileSync(join(srcDir, 'guide', 'index.md'), '# Guide')
  writeFileSync(join(srcDir, 'guide', 'note.txt'), '')
  return { root, srcDir }
}

test('resolves a page inside the source directory', () => {
  const { srcDir } = createSite()
  assert.equal(resolvePageFile(srcDir, 'guide/index.md'), join(srcDir, 'guide', 'index.md'))
})

test('rejects a path outside the source directory', () => {
  const { srcDir } = createSite()
  assert.equal(resolvePageFile(srcDir, '../guide/index.md'), undefined)
  assert.equal(resolvePageFile(srcDir, 'guide/../../guide/index.md'), undefined)
})

test('rejects a missing file and a file that is not a page', () => {
  const { srcDir } = createSite()
  assert.equal(resolvePageFile(srcDir, 'guide/missing.md'), undefined)
  assert.equal(resolvePageFile(srcDir, 'guide/note.txt'), undefined)
})

test('resolves a mounted page at the real location of its source', () => {
  const { root, srcDir } = createSite()
  const source = join(root, 'source')
  mkdirSync(join(source, 'guide'), { recursive: true })
  writeFileSync(join(source, 'guide', 'page.md'), '# Page')
  symlinkSync(source, join(srcDir, 'mount'), 'dir')
  assert.equal(resolvePageFile(srcDir, 'mount/guide/page.md'), join(source, 'guide', 'page.md'))
})

/** Creates a checkout of `cordiverse/cordis` whose content directory `docs` is linked as a source. */
function createCheckout() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'docs-theme-open-source-')))
  const repo = join(root, 'cordis')
  mkdirSync(join(repo, 'docs'), { recursive: true })
  mkdirSync(join(repo, 'packages', 'core', 'src'), { recursive: true })
  writeFileSync(join(repo, 'packages', 'core', 'src', 'fiber.ts'), '')
  writeFileSync(join(root, 'secret.ts'), '')
  symlinkSync(join(repo, 'docs'), join(root, 'link'), 'dir')
  const sources = [{ repo: 'cordiverse/cordis', path: 'docs', dir: join(root, 'link') }]
  return { root, repo, sources }
}

const blob = (path: string) => `https://github.com/cordiverse/cordis/blob/0123abc/${path}`

test('resolves a source link to its line in the local checkout of the repository', () => {
  const { repo, sources } = createCheckout()
  const file = join(repo, 'packages', 'core', 'src', 'fiber.ts')
  assert.equal(resolveSourceFile(sources, blob('packages/core/src/fiber.ts#L589-L671')), `${file}:589`)
  assert.equal(resolveSourceFile(sources, blob('packages/core/src/fiber.ts')), file)
})

test('rejects a source link of another repository, outside the checkout or to a missing file', () => {
  const { sources } = createCheckout()
  assert.equal(resolveSourceFile(sources, 'https://github.com/cordiverse/webui/blob/0/packages/core/src/fiber.ts#L1'), undefined)
  assert.equal(resolveSourceFile(sources, blob('../secret.ts#L1')), undefined)
  assert.equal(resolveSourceFile(sources, blob('%2E%2E/secret.ts#L1')), undefined)
  assert.equal(resolveSourceFile(sources, blob('packages/core/src/missing.ts#L1')), undefined)
})
