import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { CATALOG_PATH, type DocsCatalog, type DocsEntry } from './catalog.ts'
import { readDocsConfig } from './config.ts'
import type { Source } from './sources.ts'
import { TWOSLASH_PATH, TWOSLASH_SCHEMA_VERSION } from './twoslash/hash.ts'
import {
  collectBlocks, compileBlocks, createTwoslashRunner, formatFailures, loadTypeScript, runTwoslash,
  type TwoslashCatalog, type TwoslashCompilation, type TwoslashRunner,
} from './twoslash/generate.ts'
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

export interface TwoslashWatchOptions extends ContentOptions {
  /** Receives the summary of each update; defaults to `console.log`. */
  info?: (message: string) => void
  /** Receives the newly failing blocks and the errors of updates; defaults to `console.error`. */
  warn?: (message: string) => void
}

/** A running {@link watchTwoslash}. */
export interface TwoslashWatcher {
  /** Stops watching and waits for the running update. */
  close(): Promise<void>
}

/** Changes within this interval cause a single update. */
const WATCH_DEBOUNCE_MS = 150

/** Files whose changes may alter the types that the blocks see. */
const isTypeFile = (name: string) => /\.[cm]?tsx?$/.test(name) || /^tsconfig(?:\..+)?\.json$/.test(name) || name === 'package.json'

/**
 * Compiles the `twoslash` code blocks like {@link buildTwoslash}, then recompiles them whenever
 * the repository changes, and writes the results to `<content dir>/.release/twoslash.json`:
 *
 * - a change of a Markdown file in the content directory, or of the API catalog, compiles the
 *   blocks of new code only;
 * - a change of a TypeScript file, a `tsconfig*.json` or a `package.json` outside `node_modules`
 *   and hidden directories recompiles every block.
 *
 * Unlike {@link buildTwoslash}, an update writes the results of the passing blocks together with
 * the diagnostics of the failing ones (`failures`). An update that fails as a whole, and an
 * update whose results equal the file, write nothing.
 *
 * The returned promise resolves once the watcher observes changes; the first update may still
 * be running.
 *
 * @throws when the content directory does not exist or the repository has no TypeScript
 */
export async function watchTwoslash(options: TwoslashWatchOptions = {}): Promise<TwoslashWatcher> {
  const { root, path, dir } = locate(options)
  const info = options.info ?? (message => console.log(message))
  const warn = options.warn ?? (message => console.error(message))
  if (!existsSync(dir)) throw new Error(`${path}: the content directory does not exist`)
  const typescript = loadTypeScript(root)
  const out = join(dir, TWOSLASH_PATH)
  const content = path === '.' ? '' : path.split('/').join(sep) + sep
  const releaseDir = dirname(join(content, TWOSLASH_PATH))
  const catalogFile = join(content, CATALOG_PATH)

  // The runner caches the files it has read, so it is recreated when the types may change.
  let run: TwoslashRunner | undefined
  const cache = new Map<string, TwoslashCompilation>()
  let written = existsSync(out) ? readFileSync(out, 'utf8') : undefined
  let failing = new Set<string>()

  async function update(full: boolean) {
    if (full || !run) {
      cache.clear()
      run = await createTwoslashRunner({ root, typescript })
    }
    const blocks = await collectBlocks(root, path, readCatalog(join(root, catalogFile)))
    const outcome = compileBlocks(run, blocks, cache)
    const keys = new Set([...Object.keys(outcome.blocks), ...outcome.failures.map(failure => failure.digest)])
    for (const key of cache.keys()) {
      if (!keys.has(key)) cache.delete(key)
    }

    const added = outcome.failures.filter(failure => !failing.has(failure.digest))
    failing = new Set(outcome.failures.map(failure => failure.digest))
    if (added.length) warn(formatFailures(added).join('\n'))
    const failed = outcome.failures.reduce((count, failure) => count + failure.blocks.length, 0)
    info(`Twoslash: ${blocks.length} block(s) (${outcome.checked} distinct), ${blocks.length - failed} passed, ${failed} failed.`)

    const failures = outcome.failures
      .map(failure => [failure.digest, failure.messages] as const)
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
    const twoslash: TwoslashCatalog = {
      schema_version: TWOSLASH_SCHEMA_VERSION,
      source_commit: commit,
      blocks: outcome.blocks,
      ...failures.length ? { failures: Object.fromEntries(failures) } : {},
    }
    const text = JSON.stringify(twoslash, null, 2) + '\n'
    if (text === written) return
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, text)
    written = text
  }

  // Updates run one at a time; changes during an update are merged into the next one.
  let pending: 'full' | 'blocks' | undefined = 'full'
  let running: Promise<void> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false

  function flush() {
    if (closed || running || !pending) return
    const full = pending === 'full'
    pending = undefined
    running = update(full)
      .catch((error) => {
        // A failed runner is recreated by the next update.
        if (full) run = undefined
        warn(`Twoslash update failed: ${error instanceof Error ? error.message : error}`)
      })
      .finally(() => {
        running = undefined
        flush()
      })
  }

  function schedule(kind: 'full' | 'blocks') {
    if (pending !== 'full') pending = kind
    clearTimeout(timer)
    timer = setTimeout(flush, WATCH_DEBOUNCE_MS)
  }

  const { watch } = await import('chokidar')
  const watcher = watch(root, {
    ignoreInitial: true,
    ignored(file) {
      const name = relative(root, file)
      if (!name || name === releaseDir || name === catalogFile) return false
      return name.split(sep).some(part => part === 'node_modules' || part.startsWith('.'))
    },
  })
  watcher.on('all', (event, file) => {
    const name = relative(root, file)
    if (name === catalogFile) return schedule('blocks')
    if (event !== 'addDir' && event !== 'unlinkDir' && isTypeFile(basename(name))) return schedule('full')
    if (name.startsWith(content) && (event === 'unlinkDir' || name.endsWith('.md'))) return schedule('blocks')
  })
  watcher.on('error', error => warn(`Twoslash watcher error: ${error instanceof Error ? error.message : error}`))
  flush()
  // Changes made after this function resolves are observed.
  await new Promise<void>(resolve => watcher.once('ready', () => resolve()))

  return {
    async close() {
      closed = true
      clearTimeout(timer)
      await watcher.close()
      await running
    },
  }
}
