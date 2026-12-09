import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, sep } from 'node:path'
import type MarkdownIt from 'markdown-it'
import type * as ts from 'typescript'
import type { NodeError, TwoslashInstance, TwoslashNode } from 'twoslash/core'
import type { DocsEntry } from '../catalog.ts'
import { digest, normalize, TWOSLASH_SCHEMA_VERSION } from './hash.ts'

/**
 * The result of a Twoslash block, in the shape that the `typesCache.read()` hook of
 * `@shikijs/twoslash` returns (`TwoslashShikiReturn`).
 */
export interface TwoslashBlockResult {
  /** The code with Twoslash notations removed, which is rendered instead of the source. */
  code: string
  /** The hover, query, error, highlight, completion and tag nodes, positioned in {@link code}. */
  nodes: TwoslashNode[]
  /** The language of {@link code}. */
  meta: { extension: string }
}

/** The Twoslash results of a source, written to `<content dir>/.release/twoslash.json`. */
export interface TwoslashCatalog {
  /** The version of the Twoslash data format. */
  schema_version: typeof TWOSLASH_SCHEMA_VERSION
  /** The commit of the source repository from which the results were generated. */
  source_commit: string
  /** The results, keyed and sorted by the {@link digest} of the block's code. */
  blocks: Record<string, TwoslashBlockResult>
  /**
   * The diagnostics of the failing blocks, keyed and sorted by digest. Only `docs-cli twoslash
   * --watch` writes this field, which is omitted when every block passes.
   */
  failures?: Record<string, TwoslashMessage[]>
}

/** A fenced TypeScript code block selected for Twoslash. */
export interface CodeBlock {
  /**
   * The file of the block, relative to the repository root:
   * - a Markdown document under the content directory;
   * - for a JSDoc `@example`, the source file of the entry.
   */
  file: string
  /**
   * The 1-based line in {@link file}:
   * - the line of the opening fence in a Markdown document;
   * - the line of the entry's declaration for a JSDoc `@example`.
   */
  line: number
  /**
   * For a JSDoc `@example`: the entry identifier, the 1-based index of the example, and the
   * 1-based index of the overload whose documentation contains it, if any.
   */
  example?: { entry: string; index: number; overload?: number }
  /** The language of the block (`ts` or `tsx`). */
  lang: 'ts' | 'tsx'
  /** The content of the fence, as parsed by markdown-it. */
  code: string
}

/** A diagnostic of a block. */
export interface TwoslashMessage {
  /** The 1-based line and column within the block's code, when known. */
  position?: { line: number; column: number }
  text: string
}

/** A Twoslash failure of the blocks sharing one code. */
export interface TwoslashFailure {
  /** The {@link digest} of the code. */
  digest: string
  blocks: CodeBlock[]
  messages: TwoslashMessage[]
}

const LANGUAGES: Record<string, 'ts' | 'tsx'> = { ts: 'ts', typescript: 'ts', tsx: 'tsx' }
const DISABLE_FLAGS = ['notwoslash', 'no-twoslash']
const UNEXPECTED_ERRORS = 'Errors were thrown in the sample, but not included in an error tag'

/**
 * The language of a fence info string, if the block is selected:
 * - the first word (before `:` or `{`) must be `ts`, `typescript` or `tsx`;
 * - unless `all` is set, the words must include `twoslash` and must not include `notwoslash` or `no-twoslash`.
 */
export function selectLanguage(info: string, all = false) {
  const words = info.trim().split(/\s+/)
  const lang = LANGUAGES[words[0].replace(/[:{].*$/, '')]
  if (!lang || all) return lang
  if (!words.includes('twoslash') || words.some(word => DISABLE_FLAGS.includes(word))) return
  return lang
}

// The dependencies are loaded on demand, so that the other commands do not need them.
let markdown: Promise<MarkdownIt> | undefined

/** The Markdown parser, which parses the block structure as VitePress does: HTML blocks and `:::` containers of any name. */
function getMarkdown() {
  return markdown ??= Promise.all([import('markdown-it'), import('markdown-it-container')]).then(([{ default: MarkdownIt }, { default: container }]) => {
    return new MarkdownIt({ html: true }).use(container, 'any', { validate: () => true })
  })
}

/** Replaces a leading YAML frontmatter with blank lines, keeping the line numbers. */
function stripFrontmatter(source: string) {
  const match = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(source)
  if (!match) return source
  return match[0].replace(/[^\n]/g, '') + source.slice(match[0].length)
}

/** Extracts the selected fenced blocks of a Markdown document, with the 1-based lines of their opening fences. */
export async function extractBlocks(source: string, all = false) {
  return (await getMarkdown()).parse(stripFrontmatter(source), {}).flatMap((token) => {
    const lang = token.type === 'fence' && token.map ? selectLanguage(token.info, all) : undefined
    return lang ? [{ line: token.map![0] + 1, lang, code: token.content }] : []
  })
}

function walk(dir: string, files: string[]) {
  if (!existsSync(dir)) return files
  const items = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  for (const item of items) {
    if (item.name.startsWith('.') || item.name === 'node_modules') continue
    const path = join(dir, item.name)
    if (item.isDirectory()) walk(path, files)
    else if (item.isFile() && item.name.endsWith('.md')) files.push(path)
  }
  return files
}

/**
 * Collects the selected blocks of the Markdown files under `<root>/<path>` (excluding hidden
 * directories such as `.release`, and `node_modules`) and of the `@example` tags of `entries`,
 * including those of overloads.
 */
export async function collectBlocks(root: string, path: string, entries: Iterable<DocsEntry>, all = false): Promise<CodeBlock[]> {
  const blocks: CodeBlock[] = []
  for (const file of walk(join(root, path), [])) {
    const name = relative(root, file).split(sep).join('/')
    for (const block of await extractBlocks(readFileSync(file, 'utf8'), all)) blocks.push({ file: name, ...block })
  }
  for (const entry of entries) {
    const docs = [entry.doc, ...(entry.overloads ?? []).map(overload => overload.doc)]
    for (const [overload, doc] of docs.entries()) {
      for (const [index, example] of (doc?.examples ?? []).entries()) {
        for (const { lang, code } of await extractBlocks(example, all)) {
          const location = { entry: entry.id, index: index + 1, ...overload ? { overload } : {} }
          blocks.push({ file: entry.file, line: entry.line, example: location, lang, code })
        }
      }
    }
  }
  return blocks
}

function getCompilerOptions(typescript: typeof ts, root: string): ts.CompilerOptions {
  const configFile = join(root, 'tsconfig.json')
  let options: ts.CompilerOptions = {}
  if (existsSync(configFile)) {
    const { config, error } = typescript.readConfigFile(configFile, typescript.sys.readFile)
    if (error) throw new Error(typescript.flattenDiagnosticMessageText(error.messageText, '\n'))
    options = typescript.parseJsonConfigFileContent(config, typescript.sys, root).options
  }
  return {
    ...options,
    noEmit: true,
    declaration: false,
    emitDeclarationOnly: false,
    composite: false,
    incremental: false,
    tsBuildInfoFile: undefined,
  }
}

/** Loads the TypeScript module of a repository. */
export function loadTypeScript(root: string): typeof ts {
  return createRequire(join(root, 'package.json'))('typescript')
}

/** The outcome of compiling one code: a result, or the diagnostics that prevent it. */
export interface TwoslashCompilation {
  result?: TwoslashBlockResult
  errors: TwoslashMessage[]
}

/** Runs Twoslash on one block, as created by {@link createTwoslashRunner}. */
export type TwoslashRunner = (code: string, lang: 'ts' | 'tsx') => TwoslashCompilation

export interface TwoslashRunnerOptions {
  /** The repository root, which is the root of the Twoslash file system. */
  root: string
  /** The TypeScript module of the repository. */
  typescript: typeof ts
}

/**
 * Creates a function that runs Twoslash on a block within the repository. The blocks share one
 * TypeScript environment; each block is compiled as the file `index.<lang>` in the repository root.
 */
export async function createTwoslashRunner({ root, typescript }: TwoslashRunnerOptions): Promise<TwoslashRunner> {
  const { createTwoslasher, TwoslashError } = await import('twoslash/core')
  const require = createRequire(join(root, 'package.json'))
  const twoslasher: TwoslashInstance = createTwoslasher({
    tsModule: typescript,
    tsLibDirectory: dirname(require.resolve('typescript')),
    vfsRoot: root,
    compilerOptions: getCompilerOptions(typescript, root),
  })

  return function run(code, lang) {
    code = normalize(code)
    try {
      const { code: output, nodes, meta } = twoslasher(code, lang)
      return { result: { code: output, nodes, meta: { extension: meta.extension } }, errors: [] }
    } catch (error) {
      if (!(error instanceof TwoslashError)) return { errors: [{ text: error instanceof Error ? error.message : String(error) }] }
      if (error.title !== UNEXPECTED_ERRORS) return { errors: [{ text: `${error.title}: ${error.description}` }] }
      // Locate the unexpected diagnostics in the source by keeping the notations.
      const { nodes, meta } = twoslasher(code, lang, { handbookOptions: { noErrorValidation: true, keepNotations: true } })
      const expected = meta.handbookOptions.errors
      return {
        errors: nodes
          .filter((node): node is NodeError => node.type === 'error' && !expected.includes(node.code as number))
          .map(node => ({ position: { line: node.line + 1, column: node.character + 1 }, text: `TS${node.code}: ${node.text}` })),
      }
    }
  }
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortKeys((value as any)[key])]))
}

/** The outcome of {@link runTwoslash}. */
export interface TwoslashOutcome {
  /** The results of the passing blocks, keyed and sorted by digest, with object keys sorted. */
  blocks: Record<string, TwoslashBlockResult>
  /** The failures, in the order of the first location of each failing code. */
  failures: TwoslashFailure[]
  /** The number of distinct codes that were checked. */
  checked: number
}

/** Runs Twoslash on the blocks, once for each distinct normalized code. */
export async function runTwoslash(options: TwoslashRunnerOptions, blocks: readonly CodeBlock[]): Promise<TwoslashOutcome> {
  return compileBlocks(await createTwoslashRunner(options), blocks)
}

/**
 * Compiles the blocks with a runner, once for each distinct normalized code. Blocks with the same
 * normalized code share one result, computed with the language of the first block.
 *
 * @param cache - compilations by digest, which are reused and to which new compilations are added;
 *   it must be cleared whenever the runner changes
 */
export function compileBlocks(run: TwoslashRunner, blocks: readonly CodeBlock[], cache?: Map<string, TwoslashCompilation>): TwoslashOutcome {
  const groups = new Map<string, CodeBlock[]>()
  for (const block of blocks) {
    const key = digest(block.code)
    const group = groups.get(key)
    if (group) group.push(block)
    else groups.set(key, [block])
  }
  const results: [string, TwoslashBlockResult][] = []
  const failures: TwoslashFailure[] = []
  for (const [key, group] of groups) {
    let compiled = cache?.get(key)
    if (!compiled) {
      const { result, errors } = run(group[0].code, group[0].lang)
      compiled = result ? { result: sortKeys(result) as TwoslashBlockResult, errors } : { errors }
      cache?.set(key, compiled)
    }
    if (compiled.result) results.push([key, compiled.result])
    else failures.push({ digest: key, blocks: group, messages: compiled.errors })
  }
  results.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  return { blocks: Object.fromEntries(results), failures, checked: groups.size }
}

/**
 * Formats failures as lines of `<location>: <message>`:
 * - in a Markdown document, `<file>:<line>:<column>` of the diagnostic, or `<file>:<line>` of the fence;
 * - in a JSDoc `@example`, `<file>:<line> (<entry> @example <index>)` of the entry, followed by the position within the block.
 */
export function formatFailures(failures: readonly TwoslashFailure[]) {
  return failures.flatMap(({ blocks, messages }) => blocks.flatMap(block => messages.map(({ position, text }) => {
    if (block.example) {
      const { entry, index, overload } = block.example
      const at = position ? ` line ${position.line}:${position.column}` : ''
      return `${block.file}:${block.line} (${entry}${overload ? ` overload ${overload}` : ''} @example ${index}${at}): ${text}`
    }
    return position
      ? `${block.file}:${block.line + position.line}:${position.column}: ${text}`
      : `${block.file}:${block.line}: ${text}`
  })))
}
