import assert from 'node:assert/strict'
import { test } from 'node:test'
import MarkdownIt from 'markdown-it'
import { SourcePipeline, Stage, type SourceTarget } from '../../src/plugins/source-transforms/index.ts'

test('transforms run by stage, then in registration order', () => {
  const pipeline = new SourcePipeline({ srcDir: '/docs' })
  const step = (name: string, stage: number) => ({ name, stage, transform: (source: string) => source + name })
  pipeline.register(step('audience', Stage.Audience))
  pipeline.register(step('links', Stage.Links))
  pipeline.register(step('directive-1', Stage.Directives))
  pipeline.register(step('reference', Stage.References))
  pipeline.register(step('directive-2', Stage.Directives))
  assert.equal(pipeline.run('', { file: 'a.md', target: 'html' }), 'audiencedirective-1directive-2referencelinks')
})

test('the Markdown plugin applies the html target to pages under srcDir', () => {
  const pipeline = new SourcePipeline({ srcDir: '/docs' })
  const seen: [string, SourceTarget][] = []
  pipeline.register({
    name: 'record',
    stage: Stage.Links,
    transform: (source, { file, target }) => (seen.push([file, target]), source.replace('X', 'Y')),
  })
  const md = new MarkdownIt()
  pipeline.markdown(md)
  assert.equal(md.render('X', { realPath: '/docs/guide/a.md' }), '<p>Y</p>\n')
  assert.equal(md.render('X', { path: '/other/a.md' }), '<p>X</p>\n')
  assert.equal(md.render('X', {}), '<p>X</p>\n')
  assert.deepEqual(seen, [['guide/a.md', 'html']])
})
