import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { CATALOG_PATH, type DocsCatalog, type DocsEntry } from './catalog.ts'
import { readDocsConfig } from './config.ts'
import type { Source } from './sources.ts'
import { TWOSLASH_PATH, TWOSLASH_SCHEMA_VERSION } from './twoslash/hash.ts'
import { collectBlocks, formatFailures, loadTypeScript, runTwoslash, type TwoslashCatalog } from './twoslash/generate.ts'
import { validateFragments } from './validate.ts'

/** Locates the documentation of a source repository. */
export interface ContentOptions {
  /** Root of the source repository; defaults to the working directory. */
  root?: string
  /** Content directory, relative to the repository root; defaults to the root itself. */
  path?: string
}

export interface TwoslashOptions extends ContentOptions {
  /**
   * Checks every `ts`, `typescript` and `tsx` block, regardless of the `twoslash` flag, and
   * writes no file.
   */
  all?: boolean
}

/** The outcome of {@link runCheck} and {@link buildTwoslash}. */
export interface CheckResult {
  /** Errors as lines of `<file>:<line>: <message>`, with paths relative to the repository root. */
  errors: string[]
  /** A summary line, if any. */
  summary?: string
  /** The Twoslash data, when every selected block passes. */
  twoslash?: TwoslashCatalog
  /** The written file. */
  out?: string
}

function readCatalog(file: string): DocsEntry[] {
  if (!existsSync(file)) return []
  const catalog: DocsCatalog = JSON.parse(readFileSync(file, 'utf8'))
  if (catalog?.schema_version !== 1) throw new Error(`${file}: unsupported schema_version ${JSON.stringify(catalog?.schema_version)}, expected 1`)
  return Object.values(catalog.entries)
}

/** Resolves the repository root and the content directory, normalized relative to the root (`.` for the root itself). */
function locate(options: ContentOptions) {
  const root = realpathSync(resolve(options.root ?? '.'))
  const path = (options.path ?? '.').replace(/^\.\/|\/+$/g, '') || '.'
  return { root, path, dir: join(root, path) }
}

/** Checks that `docs.yaml` of the content directory is valid and every fragment lists each of its pages exactly once. */
export function runCheck(options: ContentOptions = {}): CheckResult {
  const { root, path, dir } = locate(options)
  if (!existsSync(dir)) return { errors: [`${path}: the content directory does not exist`] }
  const source: Source = { id: 'source', repo: '', branch: '', path, dir, mounts: new Map(), line: 0 }
  const { config, errors } = readDocsConfig(root, source)
  if (config) errors.push(...validateFragments(config, [...config.fragments.keys()]))
  return { errors }
}

/**
 * Compiles the `twoslash` code blocks of the content directory and of the JSDoc examples in
 * `<content dir>/.release/api-catalog.json` (generated beforehand by `api-catalog build`), and
 * writes the results to `<content dir>/.release/twoslash.json` when every block passes.
 */
export async function buildTwoslash(options: TwoslashOptions = {}): Promise<CheckResult> {
  const { root, path, dir } = locate(options)
  if (!existsSync(dir)) return { errors: [`${path}: the content directory does not exist`] }
  const entries = readCatalog(join(dir, CATALOG_PATH))
  const blocks = await collectBlocks(root, path, entries, options.all)
  const outcome = await runTwoslash({ root, typescript: loadTypeScript(root) }, blocks)
  const errors = formatFailures(outcome.failures)
  const failed = outcome.failures.reduce((count, failure) => count + failure.blocks.length, 0)
  const summary = `Twoslash: ${blocks.length} block(s) (${outcome.checked} distinct), ${blocks.length - failed} passed, ${failed} failed.`
  if (errors.length || options.all) return { errors, summary }

  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const twoslash: TwoslashCatalog = { schema_version: TWOSLASH_SCHEMA_VERSION, source_commit: commit, blocks: outcome.blocks }
  const out = join(dir, TWOSLASH_PATH)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify(twoslash, null, 2) + '\n')
  return { errors, summary, twoslash, out }
}
