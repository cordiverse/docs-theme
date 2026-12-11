import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createMarkdownRenderer, disposeMdItInstance } from 'vitepress'
import { defineSite } from '../../src/index.ts'

test('the site renders a footnote container', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cordis-docs-footnote-')))
  try {
    writeFileSync(join(root, 'site.yaml'), '')
    mkdirSync(join(root, 'docs'))
    writeFileSync(join(root, 'docs', 'index.md'), '# Home\n')

    const { markdown } = defineSite(root)
    const md = await createMarkdownRenderer(join(root, 'docs'), markdown, '/')
    try {
      assert.equal(
        md.render('::: footnote\n1. A note.\n:::\n'),
        '<div class="footnote">\n<ol>\n<li>A note.</li>\n</ol>\n</div>\n',
      )
    } finally {
      disposeMdItInstance()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
