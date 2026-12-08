import { createHash } from 'node:crypto'

/**
 * Normalizes the code of a fence before hashing: `\r\n` becomes `\n` and trailing whitespace is
 * removed. The generator and the renderer of Twoslash results share this contract.
 */
export const normalize = (code: string) => code.replace(/\r\n/g, '\n').trimEnd()

/** The SHA-256 hex digest of the normalized code of a fence, which keys its Twoslash result. */
export const digest = (code: string) => createHash('sha256').update(normalize(code)).digest('hex')

/** The version of the Twoslash data format. */
export const TWOSLASH_SCHEMA_VERSION = 1

/** Path of the Twoslash data relative to a content directory. */
export const TWOSLASH_PATH = '.release/twoslash.json'
