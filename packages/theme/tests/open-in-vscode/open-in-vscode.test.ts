import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolvePageFile } from '../../src/plugins/open-in-vscode/index.ts'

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
