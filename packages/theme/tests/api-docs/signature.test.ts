import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dropOptionalUndefined } from '../../src/plugins/api-docs/signature.ts'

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
