import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DocsEntry } from '@cordisjs/docs-cli'
import { dropOptionalUndefined, dropTopArguments, parseSignature } from '../../src/plugins/api-docs/signature.ts'

test('optional parameters and members drop the undefined that they imply, at any depth', () => {
  assert.equal(
    dropOptionalUndefined('(listener?: ((...args: any[]) => any) | undefined, options?: EventOptions | undefined) => Disposable<void>'),
    '(listener?: (...args: any[]) => any, options?: EventOptions) => Disposable<void>',
  )
  assert.equal(dropOptionalUndefined('{ a?: { b?: number | undefined } | undefined; c: string | undefined }'), '{ a?: { b?: number }; c: string | undefined }')
})

test('required types and string literals are unchanged', () => {
  assert.equal(dropOptionalUndefined('(a: string | undefined) => void'), '(a: string | undefined) => void')
  assert.equal(dropOptionalUndefined('"a?: b | undefined" | undefined'), '"a?: b | undefined" | undefined')
})

test('trailing any and unknown type arguments equal to their defaults are dropped, at any depth', () => {
  const defaults = { Fiber: ['any'], AsyncGenerator: ['unknown', 'any', 'any'], 'Fiber.Options': [null, 'unknown'] }
  assert.equal(dropTopArguments('Fiber<any>', defaults), 'Fiber')
  assert.equal(dropTopArguments('(fiber: Fiber<any>) => Promise<Fiber<any>>', defaults), '(fiber: Fiber) => Promise<Fiber>')
  assert.equal(dropTopArguments('Fiber.Options<string, unknown>', defaults), 'Fiber.Options<string>')
  assert.equal(dropTopArguments('AsyncGenerator<unknown, any, any>', defaults), 'AsyncGenerator')
  // Arguments that differ from their defaults, and arguments of parameters without defaults, are kept.
  assert.equal(dropTopArguments('Fiber<unknown>', defaults), 'Fiber<unknown>')
  assert.equal(dropTopArguments('AsyncGenerator<never, void, unknown>', defaults), 'AsyncGenerator<never, void, unknown>')
  assert.equal(dropTopArguments('Promise<any>', defaults), 'Promise<any>')
  assert.equal(dropTopArguments('"Fiber<any>"', defaults), '"Fiber<any>"')
})

test('the parameters tagged @hidden are omitted', () => {
  const overload = 'use(component: string, config: any, options: object | undefined): void'
  const entry = (fields: Partial<DocsEntry>) => ({ id: 'a:A#use', module: 'a', path: 'A#use', name: 'use', kind: 'method', file: 'a.ts', line: 1, stability: 'stable', signature: overload, ...fields }) as DocsEntry
  const names = (shape: ReturnType<typeof parseSignature>) => shape?.kind === 'call' ? shape.params.map(param => param.name) : []
  assert.deepEqual(names(parseSignature(entry({ hiddenParams: ['options'] }), overload)), ['component', 'config'])
  assert.deepEqual(names(parseSignature(entry({ overloads: [{ signature: 'use(): void' }, { signature: overload, hiddenParams: ['options'] }] }), overload)), ['component', 'config'])
})
