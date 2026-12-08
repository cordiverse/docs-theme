import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

// Runs the composable with stubs of Vue's `watch` and the DOM APIs it uses.
const source = readFileSync(new URL('../../client/composables/active-item-scroll.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } })

function fixture() {
  let active: object | null = {}
  let itemTop = 950
  let reducedMotion = false
  let shouldScroll = true
  let mutation = () => {}, resize = () => {}, cleanup = () => {}
  let frame: (() => void) | undefined
  const calls: { top: number; behavior: string }[] = []
  const container = {
    clientHeight: 600, clientTop: 0, scrollHeight: 2000, scrollTop: 100,
    querySelector: () => active && Object.assign(active, {
      getClientRects: () => [{}],
      getBoundingClientRect: () => ({ top: itemTop, height: 28 }),
    }),
    getBoundingClientRect: () => ({ top: 20 }),
    scrollTo: (options: { top: number; behavior: string }) => { calls.push(options) },
  }
  const exports: { useActiveItemScroll?: (viewport: () => object, selector: string, shouldScroll: () => boolean) => void } = {}
  runInNewContext(outputText, {
    exports,
    require: () => ({ watch: (_: unknown, callback: Function) => callback(container, undefined, (fn: () => void) => { cleanup = fn }) }),
    requestAnimationFrame: (fn: () => void) => { frame = fn; return 1 },
    cancelAnimationFrame: () => { frame = undefined },
    getComputedStyle: () => ({ scrollPaddingTop: '64px', scrollPaddingBottom: '32px' }),
    window: { matchMedia: () => ({ matches: reducedMotion }) },
    MutationObserver: class { constructor(fn: () => void) { mutation = fn } observe() {} disconnect() {} },
    ResizeObserver: class { constructor(fn: () => void) { resize = fn } observe() {} disconnect() {} },
  })
  exports.useActiveItemScroll!(() => container, '.active', () => shouldScroll)
  return {
    calls, container,
    flush: () => { const run = frame; frame = undefined; run?.() },
    mutate: () => mutation(), resize: () => resize(), cleanup: () => cleanup(),
    setActive: (top: number) => { active = {}; itemTop = top },
    reduce: () => { reducedMotion = true },
    allowScroll: (value: boolean) => { shouldScroll = value },
  }
}

test('the active item is centered within the container, bounded, and respects reduced motion', () => {
  const f = fixture()
  f.flush()
  assert.equal(f.calls[0].top, 728)
  assert.equal(f.calls[0].behavior, 'instant')
  f.setActive(2000)
  f.mutate(); f.flush()
  assert.equal(f.calls[1].top, 1400)
  assert.equal(f.calls[1].behavior, 'smooth')
  f.reduce()
  f.setActive(-100)
  f.mutate(); f.flush()
  assert.equal(f.calls[2].top, 0)
  assert.equal(f.calls[2].behavior, 'instant')
})

test('a skipped alignment is not replayed; the next active item is centered again', () => {
  const f = fixture()
  f.flush()
  f.allowScroll(false)
  f.setActive(500)
  f.mutate(); f.flush()
  f.resize(); f.flush()
  assert.equal(f.calls.length, 1)
  f.allowScroll(true)
  f.mutate(); f.flush()
  assert.equal(f.calls.length, 1)
  f.setActive(700)
  f.mutate(); f.flush()
  assert.equal(f.calls.length, 2)
  assert.equal(f.calls[1].top, 478)
})

test('repeated updates keep manual scrolling; showing or resizing realigns; cleanup cancels', () => {
  const f = fixture()
  f.container.clientHeight = 0
  f.flush()
  assert.equal(f.calls.length, 0)
  f.container.clientHeight = 600
  f.resize(); f.flush()
  assert.equal(f.calls.length, 1)
  f.container.scrollTop = 400
  f.mutate(); f.mutate(); f.flush()
  assert.equal(f.calls.length, 1)
  f.resize(); f.flush()
  assert.equal(f.calls.length, 2)
  assert.equal(f.calls[1].behavior, 'instant')
  f.setActive(1500)
  f.mutate(); f.cleanup(); f.flush()
  assert.equal(f.calls.length, 2)
})
