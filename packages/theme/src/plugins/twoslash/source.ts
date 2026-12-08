// The hash of a fence's code keys its precomputed Twoslash result; the generator in
// @cordisjs/docs-cli and the renderer share the normalization.
export { digest, normalize } from '@cordisjs/docs-cli'

/** Fence languages processed by Twoslash, mapped to the language of the Twoslash result. */
export const LANGUAGES: Record<string, string> = {
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
  js: 'js',
  javascript: 'js',
  jsx: 'jsx',
}

/** Flags that disable Twoslash on a fence, as in `@shikijs/twoslash`. */
export const DISABLE_FLAGS = ['notwoslash', 'no-twoslash']

/** Matches the `twoslash` flag, as in `@shikijs/vitepress-twoslash`. */
export const TRIGGER = /\btwoslash\b/

/**
 * Returns the Twoslash language of a fence, or `undefined` when Twoslash does not process it.
 * The fence language is split from the info string as VitePress does; the remainder is the
 * meta string in which the Shiki transformer looks for the `twoslash` flag.
 */
export function selectedLanguage(info: string) {
  const lang = info.trim().match(/^[\w-]+/)?.[0].toLowerCase()
  if (!lang) return
  const meta = info.trim().slice(lang.length)
  if (!TRIGGER.test(meta) || DISABLE_FLAGS.some(flag => meta.includes(flag))) return
  return LANGUAGES[lang]
}
