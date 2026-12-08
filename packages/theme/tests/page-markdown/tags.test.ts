import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { audienceTags, collapseBlankLines, processPageTags, processTags, type TagOptions } from '../../src/plugins/page-markdown/tags.ts'

const markdown = { unwrap: 'llm-only', drop: 'llm-exclude' }
const html = { unwrap: 'llm-exclude', drop: 'llm-only' }

/** Processes the tags and collapses the blank lines left by removed lines. */
const process = (source: string, options: TagOptions) => collapseBlankLines(processTags(source, options))

describe('audience tags', () => {
  test('blocks are unwrapped or dropped', () => {
    const source = 'foo\n\n<llm-exclude>\n\nA\n\n</llm-exclude>\n\n<llm-only>\n\nB\n\n</llm-only>\n\nbar'
    assert.equal(process(source, markdown), 'foo\n\nB\n\nbar')
    assert.equal(process(source, html), 'foo\n\nA\n\nbar')
  })

  test('the line numbers of the remaining content are preserved', () => {
    const source = 'a\n<llm-only>\nb\n</llm-only>\nc\n<llm-exclude>\nd\n</llm-exclude>\ne'
    for (const options of [markdown, html]) {
      const lines = processTags(source, options).split('\n')
      assert.equal(lines.length, 9)
      assert.deepEqual([lines[0], lines[4], lines[8]], ['a', 'c', 'e'])
    }
  })

  test('content of a block without blank lines becomes Markdown', () => {
    assert.equal(process('<llm-only>\n[a](./a.md)\n</llm-only>', markdown), '[a](./a.md)')
  })

  test('markers in fenced code blocks are kept, including indented and tilde fences', () => {
    for (const source of [
      '```md\n<llm-only>\n\nexample\n\n</llm-only>\n```',
      '~~~\n<llm-exclude>\n~~~',
      '- example:\n\n  ```\n  <llm-only>\n  ```',
      '````md\n```\n<llm-only>\n```\n````',
    ]) {
      assert.equal(process(source, markdown), source)
      assert.equal(process(source, html), source)
    }
  })

  test('blank lines in code blocks are kept', () => {
    assert.equal(process('<llm-only>\n\nA\n\n</llm-only>\n\n```\na\n\n\nb\n```', markdown), 'A\n\n```\na\n\n\nb\n```')
  })

  test('markers after block quote prefixes are recognized', () => {
    const source = 'text\n\n<llm-only>\n\n> **Links**\n>\n> - [a](/a)\n>\n> </llm-only>\n\nafter'
    assert.equal(process(source, markdown), 'text\n\n> **Links**\n>\n> - [a](/a)\n\nafter')
    assert.equal(process(source, html), 'text\n\nafter')
    assert.equal(process('> quote\n>\n> <llm-exclude>\n> hidden\n> </llm-exclude>\n>\n> more', markdown), '> quote\n>\n> more')
  })

  test('pairs within a line are processed, except in code spans', () => {
    assert.equal(process('a <llm-only>b</llm-only> c', markdown), 'a b c')
    assert.equal(process('a <llm-only>b</llm-only> c', html), 'a  c')
    assert.equal(process('use `<llm-only>x</llm-only>` here', markdown), 'use `<llm-only>x</llm-only>` here')
  })

  test('an unclosed dropped block is an error', () => {
    assert.throws(() => processTags('foo\n\n<llm-exclude>\n\nbar', markdown), /<llm-exclude> is not closed/)
  })

  test('the frontmatter is kept and sources without markers are unchanged', () => {
    const source = '---\ntitle: <llm-only>\n---\n\n# A\n\n<llm-only>\nB\n</llm-only>\n'
    const processed = processPageTags(source, markdown)
    assert(processed.startsWith('---\ntitle: <llm-only>\n---\n'))
    assert.equal(collapseBlankLines(processed.slice(processed.indexOf('# A'))), '# A\n\nB')
    const plain = '---\na: 1\n---\n\n# A\n\n\n\ntext\n'
    assert.equal(processPageTags(plain, markdown), plain)
  })

  test('the transform selects the content by target', () => {
    const { transform } = audienceTags()
    const source = '<llm-only>L</llm-only><llm-exclude>H</llm-exclude>'
    assert.equal(transform(source, { file: 'a.md', target: 'html' }), 'H')
    assert.equal(transform(source, { file: 'a.md', target: 'markdown' }), 'L')
    assert.throws(() => transform('<llm-only>\nx', { file: 'a.md', target: 'html' }), /^Error: docs\/a\.md: <llm-only> is not closed/)
  })
})
