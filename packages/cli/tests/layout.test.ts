import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, mkdtempSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { readDocsConfig, readSiteConfig } from '../src/config.ts'
import { loadLayout, validateLayout } from '../src/layout.ts'
import { MountTable, type Mount } from '../src/mounts.ts'
import { readSources, type Source } from '../src/sources.ts'
import { checkIgnored, syncMounts } from '../src/sync.ts'
import { linkSources } from '../src/link.ts'

/** Creates a site root with the given files; content directories live under `content/`. */
function fixture(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'cordis-layout-'))
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

function linkSource(root: string, id: string) {
  mkdirSync(join(root, '.sources'), { recursive: true })
  symlinkSync(join(root, 'content', id), join(root, '.sources', id), 'dir')
}

/** The `sources` section of site.yaml with the given mounts of cordis and webui. */
function sources(cordis: string[], webui: string[] = []) {
  const mounts = (list: string[]) => list.length ? `    mounts:\n${list.map(line => `      ${line}\n`).join('')}` : ''
  return 'sources:\n'
    + `  cordis:\n    repo: cordiverse/cordis\n    path: docs\n${mounts(cordis)}`
    + `  webui:\n    repo: cordiverse/webui\n    path: docs\n${mounts(webui)}`
}

const CORDIS_DOCS = [
  'sidebar:',
  '  guide:',
  '    - index.md',
  '    - text: Basics',
  '      items:',
  '        - basics/start.md',
  '    - link: core/index.md',
  '      items:',
  '        - core/context.md',
  '  reference:',
  '    - index.md',
].join('\n')

const CORDIS_FILES = {
  'content/cordis/docs.yaml': CORDIS_DOCS,
  'content/cordis/guide/index.md': '# Guide\n',
  'content/cordis/guide/basics/start.md': '# Start\n',
  'content/cordis/guide/core/index.md': '# Core\n',
  'content/cordis/guide/core/context.md': '# Context\n',
  'content/cordis/reference/index.md': '# Reference\n',
  'content/webui/docs.yaml': 'sidebar:\n  reference:\n    - index.md\n  guide:\n    - index.md\n',
  'content/webui/reference/index.md': '# WebUI\n',
  'content/webui/guide/index.md': '# WebUI Guide\n',
}

describe('sources', () => {
  test('sources are read from site.yaml with their mounts', () => {
    const root = fixture({ 'site.yaml': sources(['guide: /guide/cordis/']) + 'nav: []\n' })
    try {
      const [cordis, webui] = readSources(root)
      assert.deepEqual([cordis.id, cordis.branch, cordis.dir, [...cordis.mounts].map(([name, { url }]) => [name, url])], [
        'cordis', 'main', join(root, '.sources/cordis'), [['guide', '/guide/cordis/']],
      ])
      assert.equal(webui.mounts.size, 0)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('invalid ids, keys, repos and mounts are reported with their lines', () => {
    const root = fixture({
      'site.yaml': [
        'sources:',
        '  site: { repo: cordiverse/docs, path: docs }',
        '  Bad_Id: { repo: a/b, path: docs }',
        '  a: { repo: a/a, path: docs, target: x }',
        '  b: { repo: nope, path: docs }',
        '  c:',
        '    repo: a/c',
        '    path: docs',
        '    mounts: { guide: /, reference: guide/x/, api: /api }',
      ].join('\n'),
    })
    try {
      assert.throws(() => readSources(root), (error: Error) => {
        assert.deepEqual(error.message.split('\n').map(line => line.match(/^site\.yaml:(\d+)/)?.[1]), ['2', '3', '4', '5', '9', '9', '9'])
        return true
      })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('source links', () => {
  test('a spec names a source or a repository, whose sources are all linked', async () => {
    const root = fixture({
      'site.yaml': 'sources:\n'
        + '  cordis:\n    repo: cordiverse/cordis\n    path: docs\n'
        + '  std:\n    repo: cordiverse/cordis\n    path: std\n'
        + '  webui:\n    repo: cordiverse/webui\n    path: docs\n',
      'cordis/docs/index.md': '',
      'cordis/std/index.md': '',
      'webui/docs/index.md': '',
    })
    const log = console.log
    console.log = () => {}
    try {
      await linkSources(root, [`cordiverse/Cordis=${join(root, 'cordis')}`])
      assert.equal(readlinkSync(join(root, '.sources/cordis')), join(root, 'cordis/docs'))
      assert.equal(readlinkSync(join(root, '.sources/std')), join(root, 'cordis/std'))
      assert.throws(() => lstatSync(join(root, '.sources/webui')), /ENOENT/)
      await linkSources(root, [`webui=${join(root, 'webui')}`])
      assert.equal(readlinkSync(join(root, '.sources/webui')), join(root, 'webui/docs'))
      await assert.rejects(linkSources(root, [`cordiverse/unknown=${root}`]), /Expected <source>=/)
    } finally {
      console.log = log
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('configuration files', () => {
  test('docs.yaml reports invalid items with their lines', () => {
    const root = fixture({
      'site.yaml': sources([]),
      'content/cordis/guide/index.md': '',
      'content/cordis/docs.yaml': [
        'sidebar:',
        '  guide:',
        '    - ../outside.md',
        '    - { text: A, link: b.md, items: [] }',
        '    - { title: A }',
        '    - { include: cordis:guide }',
        '  missing:',
        '    - index.md',
        'extra: 1',
      ].join('\n'),
    })
    try {
      linkSource(root, 'cordis')
      const [cordis, webui] = readSources(root)
      const { errors } = readDocsConfig(root, cordis)
      assert.deepEqual(errors.map(error => error.match(/^\.sources\/cordis\/docs\.yaml:(\d+): /)?.[1]).sort(), ['3', '4', '5', '6', '7', '9'])
      assert(errors.some(error => /:9: unknown key "extra"/.test(error)))
      assert(errors.some(error => /:7: fragment "missing" is not a directory/.test(error)))
      assert(errors.some(error => /:6: unknown key "include"/.test(error)))
      assert.match(readDocsConfig(root, webui).errors[0], /source "webui" is not linked/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('site.yaml sidebars are a fragment reference or a list of items with top-level includes', () => {
    const root = fixture({
      'site.yaml': [
        'nav: [{ text: Guide, link: /guide/cordis/ }]',
        'sidebar:',
        '  /guide/cordis/: cordis:guide',
        '  /reference/:',
        '    - index.md',
        '    - { include: cordis:reference }',
        '    - text: Cordis',
        '      items:',
        '        - { include: cordis:reference }',
        '    - cordis:reference',
        '    - { include: webui:reference, path: webui/ }',
        '  guide: cordis:guide',
      ].join('\n'),
    })
    try {
      const { config, errors } = readSiteConfig(root)
      assert.deepEqual(config!.nav, [{ text: 'Guide', link: '/guide/cordis/' }])
      assert.equal(config!.sidebars[0].kind, 'fragment')
      const items = config!.sidebars[1]
      assert(items.kind === 'items')
      assert.deepEqual(items.entries.map(entry => entry.kind), ['page', 'include', 'group'])
      assert.deepEqual(errors.map(error => error.match(/^site\.yaml:(\d+)/)?.[1]), ['9', '10', '11', '12'])
      assert.match(errors[0], /only allowed at the top level/)
      assert.match(errors[2], /unknown key "path"/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('public URL', () => {
  test('site.yaml declares the public URL of the site, without a trailing slash', () => {
    for (const [value, expected] of [['https://cordis.dev/', 'https://cordis.dev'], ['http://a.io/docs', 'http://a.io/docs']]) {
      const root = fixture({ 'site.yaml': `publicUrl: ${value}\n` })
      try {
        const { config, errors } = readSiteConfig(root)
        assert.deepEqual(errors, [])
        assert.equal(config!.publicUrl, expected)
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    }
    const root = fixture({ 'site.yaml': 'publicUrl: cordis.dev\n' })
    try {
      const { config, errors } = readSiteConfig(root)
      assert.equal(config!.publicUrl, undefined)
      assert.match(errors[0], /invalid publicUrl "cordis\.dev"/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('mounts and sidebars', () => {
  function layout(site: string, extra: Record<string, string> = {}) {
    const root = fixture({ 'site.yaml': site, ...CORDIS_FILES, ...extra })
    linkSource(root, 'cordis')
    linkSource(root, 'webui')
    return { root, layout: loadLayout(root) }
  }

  test('mounted fragments are linked and spliced into the sidebars, with site pages', () => {
    const { root, layout: result } = layout(sources(['guide: /guide/cordis/', 'reference: /reference/cordis/'], ['reference: /reference/webui/']) + [
      'sidebar:',
      '  /guide/cordis/: cordis:guide',
      '  /reference/:',
      '    - index.md',
      '    - { include: cordis:reference }',
      '    - text: WebUI',
      '      items:',
      '        - webui.md',
      '    - { include: webui:reference }',
    ].join('\n'), { 'docs/reference/index.md': '# Reference\n', 'docs/reference/webui.md': '# About WebUI\n' })
    try {
      assert.deepEqual(result.errors, [])
      assert.deepEqual(result.mounts.mounts.map(mount => [mount.url, `${mount.source.id}:${mount.fragment}`]), [
        ['/guide/cordis/', 'cordis:guide'],
        ['/reference/cordis/', 'cordis:reference'],
        ['/reference/webui/', 'webui:reference'],
      ])
      assert.deepEqual(result.sidebars[0].entries, [
        { kind: 'page', file: 'guide/cordis/index.md' },
        { kind: 'group', text: 'Basics', items: [{ kind: 'page', file: 'guide/cordis/basics/start.md' }] },
        { kind: 'link', file: 'guide/cordis/core/index.md', items: [{ kind: 'page', file: 'guide/cordis/core/context.md' }] },
      ])
      assert.deepEqual(result.sidebars[1].entries, [
        { kind: 'page', file: 'reference/index.md' },
        { kind: 'page', file: 'reference/cordis/index.md' },
        { kind: 'group', text: 'WebUI', items: [{ kind: 'page', file: 'reference/webui.md' }] },
        { kind: 'page', file: 'reference/webui/index.md' },
      ])
      assert.equal(readlinkSync(join(root, 'docs/reference/cordis')), '../../.sources/cordis/reference')
      assert.deepEqual(validateLayout(result), [])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('a mounted fragment may be left out of the sidebars; unmounted fragments are not built', () => {
    const { root, layout: result } = layout(sources(['guide: /guide/cordis/']) + 'sidebar: {}\n', {
      // Not checked, as cordis:reference is not mounted.
      'content/cordis/reference/unlisted.md': '',
    })
    try {
      assert.deepEqual(result.errors, [])
      assert.deepEqual(result.mounts.mounts.map(mount => mount.url), ['/guide/cordis/'])
      assert.deepEqual(validateLayout(result), [])
      assert.throws(() => lstatSync(join(root, 'docs/reference')), /ENOENT/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('inconsistent mounts and sidebars are errors', () => {
    const { root, layout: result } = layout(sources(
      ['guide: /guide/', 'reference: /guide/cordis/', 'missing: /missing/'],
      ['reference: /reference/webui/', 'guide: /guide-webui/'],
    ) + [
      'sidebar:',
      '  /guide/: cordis:guide',
      '  /api/: webui:reference',
      '  /reference/:',
      '    - { include: webui:reference }',
      '    - { include: cordis:reference }',
      '    - { include: nobody:guide }',
      '    - webui/index.md',
      '    - absent.md',
      '  /guide-webui/: webui:guide',
      '  /guide-webui/x/:',
      '    - { include: webui:guide }',
    ].join('\n'))
    try {
      const expected = [
        /^site\.yaml:7: cordis:reference cannot be mounted at \/guide\/cordis\/: cordis:guide overlaps the mount of \/guide\/$/,
        // cordis:reference (line 20) failed to mount and has been reported above.
        /^site\.yaml:17: webui:reference is mounted at \/reference\/webui\/, outside sidebar \/api\/$/,
        /^site\.yaml:21: unknown source "nobody"$/,
        /^site\.yaml:22: site page docs\/reference\/webui\/index\.md lies inside the mount of webui:reference$/,
        /^site\.yaml:23: docs\/reference\/absent\.md does not exist$/,
        /^site\.yaml:26: webui:guide is mounted at \/guide-webui\/, outside sidebar \/guide-webui\/x\/$/,
      ]
      assert.equal(result.errors.length, expected.length, result.errors.join('\n'))
      expected.forEach((pattern, index) => assert.match(result.errors[index], pattern))
      // A fragment that the source does not declare is skipped, so that a site can name the
      // fragments of a source that has not published them yet.
      const skipped = result.warnings.filter(warning => warning.includes('"missing"'))
      assert.equal(skipped.length, 1, result.warnings.join('\n'))
      assert.match(skipped[0], /^site\.yaml:8: cordis does not declare fragment "missing"; skipping \/missing\/$/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('an included fragment must be mounted', () => {
    const { root, layout: result } = layout(sources(['guide: /guide/cordis/']) + 'sidebar:\n  /reference/cordis/: cordis:reference\n')
    try {
      assert.deepEqual(result.errors, ['site.yaml:11: cordis:reference is not mounted; declare it in the "mounts" of source "cordis"'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('a fragment is included in at most one sidebar', () => {
    const { root, layout: result } = layout(sources(['guide: /guide/cordis/']) + [
      'sidebar:',
      '  /guide/cordis/: cordis:guide',
      '  /guide/:',
      '    - { include: cordis:guide }',
    ].join('\n'))
    try {
      assert.deepEqual(result.errors, ['site.yaml:13: cordis:guide is already included in sidebar /guide/cordis/'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('mounted fragments must list every page exactly once', () => {
    const { root, layout: result } = layout(sources(['guide: /guide/cordis/']), {
      'content/cordis/docs.yaml': CORDIS_DOCS.replace('        - core/context.md', '        - core/context.md\n        - core/context.md\n        - core/gone.md'),
      'content/cordis/guide/extra.md': '',
      'content/cordis/guide/.hidden/skipped.md': '',
      'content/cordis/guide/node_modules/skipped.md': '',
    })
    try {
      assert.deepEqual(validateLayout(result).map(error => error.replace(/^\S+:(\d+): /, '$1: ')), [
        '10: guide/core/context.md is already listed at line 9',
        '11: guide/core/gone.md does not exist',
        '2: guide/extra.md is not listed in fragment "guide"',
      ])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('the mount table maps between site paths and source paths', () => {
    const cordis = { id: 'cordis', repo: 'cordiverse/cordis', path: 'docs' } as Source
    const table = new MountTable([{ url: '/guide/cordis/', dir: 'guide/cordis', source: cordis, fragment: 'guide', entries: [] }])
    assert.deepEqual(table.locate('guide/cordis/core/context.md')?.path, 'guide/core/context.md')
    assert.equal(table.locate('guide/index.md'), undefined)
    assert.deepEqual(table.resolve('cordis', 'guide/core/'), { file: 'guide/cordis/core/' })
    assert.deepEqual(table.resolve('site', 'index.md'), { file: 'index.md' })
    assert.match((table.resolve('cordis', 'reference/index.md') as { error: string }).error, /cordis:reference is not mounted/)
    assert.deepEqual(table.repositoryFile('guide/cordis/core/context.md'), { repo: 'cordiverse/cordis', path: 'docs/guide/core/context.md' })
    assert.deepEqual(table.repositoryFile('index.md'), { repo: 'cordiverse/docs', path: 'docs/index.md' })
  })
})

describe('mount points', () => {
  const mount = (dir: string, id: string, fragment: string): Mount =>
    ({ url: `/${dir}/`, dir, source: { id } as Source, fragment, entries: [] })

  test('links are created idempotently, stale links removed, and other files kept', () => {
    const root = fixture({ 'docs/index.md': '', 'docs/taken/x/keep.md': '' })
    try {
      assert.deepEqual(syncMounts(root, [mount('a/b', 'cordis', 'guide')]), [])
      assert.equal(readlinkSync(join(root, 'docs/a/b')), '../../.sources/cordis/guide')
      assert.deepEqual(syncMounts(root, [mount('a/b', 'cordis', 'guide')]), [])
      assert.deepEqual(syncMounts(root, [mount('c', 'cordis', 'guide'), mount('taken/x', 'cordis', 'reference')]).length, 1)
      assert.throws(() => lstatSync(join(root, 'docs/a')), /ENOENT/)
      assert(lstatSync(join(root, 'docs/c')).isSymbolicLink())
      assert(lstatSync(join(root, 'docs/taken/x')).isDirectory())
      symlinkSync('/elsewhere', join(root, 'docs/foreign'))
      assert.match(syncMounts(root, [mount('foreign', 'cordis', 'guide')])[0], /occupied/)
      assert(lstatSync(join(root, 'docs/index.md')).isFile())
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('mount points not ignored by Git are reported', () => {
    const root = fixture({ '.gitignore': '/docs/a\n' })
    try {
      execFileSync('git', ['init', '-q'], { cwd: root })
      assert.deepEqual(checkIgnored(root, [mount('a', 'cordis', 'guide')]), [])
      assert.match(checkIgnored(root, [mount('b', 'cordis', 'guide')])[0], /add "\/docs\/b" to \.gitignore/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
