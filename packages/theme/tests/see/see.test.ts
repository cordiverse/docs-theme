import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import MarkdownIt from 'markdown-it'
import { seeContainer, seeReferences } from '../../src/plugins/see/index.ts'

const { transform } = seeReferences()
const run = (source: string) => transform(source, { file: 'guide/index.md', target: 'html' })

describe('see containers', () => {
  test('a reference of one link to a page becomes a breadcrumb', () => {
    assert.equal(run('::: see\n[Fiber](./fiber.md#tasks)\n:::'), '::: see\n<Breadcrumb href="./fiber.md#tasks" />\n:::')
    assert.equal(run([
      '::: see',
      '- [Effects](doc:cordis/guide/effects.md)',
      '- [`Context.inject`](api:cordis:Context#inject)',
      '- [GitHub](https://github.com)',
      '- [Effects](./effects.md) for cleanup',
      '- [Logo](./logo.png)',
      ':::',
    ].join('\n')), [
      '::: see',
      '- <Breadcrumb href="doc:cordis/guide/effects.md" />',
      '- [`Context.inject`](api:cordis:Context#inject)',
      '- [GitHub](https://github.com)',
      '- [Effects](./effects.md) for cleanup',
      '- [Logo](./logo.png)',
      ':::',
    ].join('\n'))
  })

  test('containers in code are kept', () => {
    const source = '```md\n::: see\n[Fiber](./fiber.md)\n:::\n```'
    assert.equal(run(source), source)
  })

  test('containers with a title or with other content are errors', () => {
    assert.throws(() => run('# Guide\n\n::: see Fiber\n[Fiber](./fiber.md)\n:::'), /guide\/index\.md:3: a "::: see" container has no title/)
    assert.throws(() => run('::: see\nA.\n\nB.\n:::'), /guide\/index\.md:1: a "::: see" container contains one paragraph or one unordered list/)
    assert.throws(() => run('::: see\n1. A\n:::'), /contains one paragraph or one unordered list/)
  })

  test('the label precedes a paragraph on its line and a list above it', () => {
    const md = new MarkdownIt({ html: true }).use(seeContainer)
    assert.match(md.render('::: see\nA\n:::'), /^<div class="custom-block see see-inline"><div class="see-label">See<\/div>\n<p>A<\/p>\n<\/div>/)
    assert.match(md.render('::: see\n<Breadcrumb href="./a.md" />\n:::'), /^<div class="custom-block see see-inline">/)
    assert.match(md.render('::: see\n- A\n- B\n:::'), /^<div class="custom-block see see-list"><div class="see-label">See<\/div>\n<ul>/)
  })
})
