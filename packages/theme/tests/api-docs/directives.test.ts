import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { parseDirectives } from '../../src/plugins/api-docs/directives.ts'

const levels = (source: string) => parseDirectives(source).directives.map(d => [d.id, d.level])

describe('::: api directives', () => {
  test('a directive selects the entry after `api` and keeps its body', () => {
    const source = ['# Title', '', '::: api cordis:Context#use', 'Note **here**.', '', ':::', '', '::: api cordis:Events#"cli/error"', ':::'].join('\n')
    const { directives, errors } = parseDirectives(source)
    assert.deepEqual(errors, [])
    assert.deepEqual(directives, [
      { id: 'cordis:Context#use', start: 2, end: 5, level: 2, body: 'Note **here**.\n' },
      { id: 'cordis:Events#"cli/error"', start: 7, end: 8, level: 2, body: '' },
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
    assert.deepEqual(levels(source), [['cordis:D', 2]])
  })

  test('containers nested in the body are kept in the body', () => {
    const source = ['::: api cordis:A', '::: tip', 'x', ':::', '```', ':::', '```', ':::', 'after'].join('\n')
    const [directive] = parseDirectives(source).directives
    assert.equal(directive.end, 7)
    assert.equal(directive.body, '::: tip\nx\n:::\n```\n:::\n```')
    const long = parseDirectives([':::: api cordis:A', ':::', '::::'].join('\n')).directives
    assert.equal(long[0].end, 2)
  })

  test('the heading level is one below the nearest preceding heading, within 2 to 6', () => {
    const source = [
      '::: api cordis:A', ':::',
      '# H1', '::: api cordis:B', ':::',
      '### H3', '```', '## in code', '```', '::: api cordis:C', ':::',
      '###### H6', '::: api cordis:D', ':::',
      'Setext', '------', '::: api cordis:E', ':::',
      '## H2', '::: api cordis:F', '#### in body', ':::', '::: api cordis:G', ':::',
      '- item', '---', '::: api cordis:H', ':::',
    ].join('\n')
    assert.deepEqual(levels(source), [
      ['cordis:A', 2], ['cordis:B', 2], ['cordis:C', 4], ['cordis:D', 6],
      ['cordis:E', 3], ['cordis:F', 3], ['cordis:G', 3], ['cordis:H', 3],
    ])
  })

  test('members are nested below the directive of their owner under the same heading', () => {
    const source = [
      '# Page',
      '::: api m:Http', ':::',
      '::: api m:Http#get', ':::',
      '::: api m:Http.Config', ':::',
      '::: api m:Http.Config#timeout', ':::',
      '::: api m:Http#post', ':::',
      '::: api m:HttpError', ':::',
      '## Section',
      '::: api m:Http#put', ':::',
    ].join('\n')
    assert.deepEqual(levels(source), [
      ['m:Http', 2], ['m:Http#get', 3], ['m:Http.Config', 3], ['m:Http.Config#timeout', 4],
      ['m:Http#post', 3], ['m:HttpError', 2], ['m:Http#put', 3],
    ])
  })

  test('invalid directives are reported with their lines', () => {
    const { directives, errors } = parseDirectives(['text', '::: api', ':::', '::: api cordis:A', 'unclosed'].join('\n'))
    assert.deepEqual(directives, [])
    assert.deepEqual(errors.map(e => e.line), [2, 4])
    assert.match(errors[0].message, /missing entry id/)
    assert.match(errors[1].message, /not closed/)
  })
})
