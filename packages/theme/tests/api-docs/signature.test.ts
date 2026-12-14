import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dropOptionalUndefined, dropTopArguments } from '../../src/plugins/api-docs/signature.ts'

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

test('trailing any and unknown type arguments are dropped, at any depth', () => {
  assert.equal(dropTopArguments('Fiber<unknown>'), 'Fiber')
  assert.equal(dropTopArguments('AsyncGenerator<never, void, unknown>'), 'AsyncGenerator<never, void>')
  assert.equal(dropTopArguments('(fiber: Fiber<any>) => Promise<Map<string, unknown>>'), '(fiber: Fiber) => Promise<Map<string>>')
  // Arguments before others, type parameters and string literals are kept.
  assert.equal(dropTopArguments('Map<any, string>'), 'Map<any, string>')
  assert.equal(dropTopArguments('<T = any>(value: T) => T'), '<T = any>(value: T) => T')
  assert.equal(dropTopArguments('"Fiber<unknown>"'), '"Fiber<unknown>"')
})
