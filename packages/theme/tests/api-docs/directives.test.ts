import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { parseDirectives } from '../../src/plugins/api-docs/directives.ts'

const ids = (source: string) => parseDirectives(source).directives.map(d => d.id)

describe('::: api directives', () => {
  test('a directive selects the entry after `api` and keeps its body', () => {
    const source = ['# Title', '', '::: api cordis:Context#use', 'Note **here**.', '', ':::', '', '::: api cordis:Events#"cli/error"', ':::'].join('\n')
    const { directives, errors } = parseDirectives(source)
    assert.deepEqual(errors, [])
    assert.deepEqual(directives, [
      { id: 'cordis:Context#use', start: 2, end: 5, body: 'Note **here**.\n' },
      { id: 'cordis:Events#"cli/error"', start: 7, end: 8, body: '' },
    ])
  })

  test('directives in code blocks and frontmatter are ignored', () => {
    const source = [
      '---', 'title: x', '# not a heading', '---',
      '```md', '::: api cordis:A', ':::', '```',
      '~~~~', '```', '::: api cordis:B', '~~~~',
      '- item', '  ```', '  ::: api cordis:C', '  ```',
      '::: api cordis:D', ':::',
    ].join('\n')
    assert.deepEqual(ids(source), ['cordis:D'])
  })

  test('containers nested in the body are kept in the body', () => {
    const source = ['::: api cordis:A', '::: tip', 'x', ':::', '```', ':::', '```', ':::', 'after'].join('\n')
    const [directive] = parseDirectives(source).directives
    assert.equal(directive.end, 7)
    assert.equal(directive.body, '::: tip\nx\n:::\n```\n:::\n```')
    const long = parseDirectives([':::: api cordis:A', ':::', '::::'].join('\n')).directives
    assert.equal(long[0].end, 2)
  })

  test('the mode precedes the entry id', () => {
    const { directives } = parseDirectives(['::: api flat cordis:Fiber', ':::', '::: api   flat   cordis:Fiber', ':::', '::: api code cordis:Component', ':::'].join('\n'))
    assert.deepEqual(directives.map(d => [d.id, d.mode]), [['cordis:Fiber', 'flat'], ['cordis:Fiber', 'flat'], ['cordis:Component', 'code']])
    assert.match(parseDirectives('::: api flat\n:::').errors[0].message, /missing entry id/)
  })

  test('invalid directives are reported with their lines', () => {
    const { directives, errors } = parseDirectives(['text', '::: api', ':::', '::: api cordis:A', 'unclosed'].join('\n'))
    assert.deepEqual(directives, [])
    assert.deepEqual(errors.map(e => e.line), [2, 4])
    assert.match(errors[0].message, /missing entry id/)
    assert.match(errors[1].message, /not closed/)
  })
})
