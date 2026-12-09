import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, rmSync, symlinkSync, unlinkSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import prompts from 'prompts'
import { readSources, SOURCES_DIR, type Source } from './sources.ts'

/** Directories searched for local checkouts, below the search root. */
const MAX_DEPTH = 3

function git(cwd: string, ...args: string[]) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

/** Extracts `<owner>/<name>` from a GitHub remote URL. */
function githubRepo(url: string) {
  return url.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/i)?.[1].toLowerCase()
}

/** Finds main working trees of Git repositories under `dir`, skipping hidden directories and `node_modules`. */
function findRepos(dir: string, depth = 1): string[] {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return []
  }
  if (entries.includes('.git') && lstatSync(join(dir, '.git')).isDirectory()) return [dir]
  if (depth > MAX_DEPTH) return []
  return entries
    .filter(name => !name.startsWith('.') && name !== 'node_modules')
    .filter(name => lstatSync(join(dir, name)).isDirectory())
    .flatMap(name => findRepos(join(dir, name), depth + 1))
}

/** Returns the working trees (including linked worktrees) of local clones of `source.repo` that contain `source.path`. */
function findCandidates(source: Source, repos: string[]) {
  return repos
    .filter(repo => githubRepo(git(repo, 'config', '--get', 'remote.origin.url')) === source.repo.toLowerCase())
    .flatMap(repo => git(repo, 'worktree', 'list', '--porcelain')
      .split('\n')
      .filter(line => line.startsWith('worktree '))
      .map(line => line.slice(9)))
    .filter(worktree => existsSync(join(worktree, source.path)))
}

function isSymlink(path: string) {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

function currentLink(source: Source) {
  return isSymlink(source.dir) ? readlinkSync(source.dir) : undefined
}

/** Points `.sources/<id>` at a content directory; `dir` may be relative to `.sources/`. */
function link(root: string, source: Source, dir: string) {
  if (isSymlink(source.dir)) {
    unlinkSync(source.dir)
  } else if (existsSync(source.dir)) {
    throw new Error(`${relative(root, source.dir)} exists and is not a symbolic link`)
  }
  mkdirSync(dirname(source.dir), { recursive: true })
  symlinkSync(dir, source.dir, 'dir')
  console.log(`${relative(root, source.dir)} -> ${dir}`)
}

/**
 * Parses specs of the form `<target>=<repository directory>`, where the target is either
 * - a source id, which selects that source, or
 * - a repository `<owner>/<name>`, which selects every source of the repository.
 */
function parseSpecs(specs: string[], sources: Source[]) {
  const result = new Map<Source, string>()
  for (const spec of specs) {
    const index = spec.indexOf('=')
    const target = spec.slice(0, index)
    const selected = target.includes('/')
      ? sources.filter(source => source.repo.toLowerCase() === target.toLowerCase())
      : sources.filter(source => source.id === target)
    if (index < 0 || !selected.length) throw new Error(`Expected <source>=<repository directory> or <owner>/<name>=<repository directory>, got "${spec}"`)
    for (const source of selected) {
      const dir = resolve(spec.slice(index + 1), source.path)
      if (!existsSync(dir)) throw new Error(`${dir} does not exist`)
      result.set(source, dir)
    }
  }
  return result
}

export interface LinkOptions {
  /** Directory searched for local checkouts; defaults to the parent of the site root. */
  search?: string
}

/**
 * Points `.sources/<id>` of the site at the content directories of local checkouts:
 * - `specs` of the form `<source>=<repository directory>` or `<owner>/<name>=<repository directory>`
 *   select the checkouts explicitly, the latter for every source of the repository;
 * - otherwise, checkouts (including linked worktrees) whose `origin` is the source repository
 *   are searched; several candidates are offered for selection in a terminal.
 */
export async function linkSources(root: string, specs: string[] = [], options: LinkOptions = {}) {
  const sources = readSources(root)
  const explicit = parseSpecs(specs, sources)
  if (explicit.size) {
    for (const [source, dir] of explicit) link(root, source, dir)
    return
  }
  const search = resolve(options.search ?? resolve(root, '..'))
  const repos = findRepos(search)
  for (const source of sources) {
    const candidates = findCandidates(source, repos).map(worktree => join(worktree, source.path))
    const current = currentLink(source)
    if (!candidates.length) {
      console.warn(`${source.id}: no local checkout of ${source.repo} with ${source.path}/ found under ${search}`)
      continue
    }
    let dir = candidates[0]
    if (candidates.length > 1) {
      if (!process.stdin.isTTY) throw new Error(`${source.id}: several candidates found; specify one as ${source.id}=<dir>`)
      const response = await prompts({
        type: 'select',
        name: 'dir',
        message: `${source.id} (${source.repo})`,
        choices: candidates.map(dir => ({ title: dir === current ? `${dir} (current)` : dir, value: dir })),
        initial: Math.max(0, candidates.indexOf(current!)),
      })
      if (!response.dir) return
      dir = response.dir
    }
    if (dir !== current) link(root, source, dir)
  }
}

/** Clones the configured branch of each source into `.sources/.clones/<id>` and links it. */
export function cloneSources(root: string) {
  const clones = resolve(root, SOURCES_DIR, '.clones')
  for (const source of readSources(root)) {
    const dir = join(clones, source.id)
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(clones, { recursive: true })
    execFileSync('git', [
      'clone', '--depth', '1', '--branch', source.branch, '--',
      `https://github.com/${source.repo}.git`, dir,
    ], { stdio: 'inherit' })
    const content = join(dir, source.path)
    if (!existsSync(content)) throw new Error(`${source.repo}@${source.branch} has no ${source.path}/`)
    link(root, source, relative(dirname(source.dir), content))
  }
}

/** Returns one line for each source: its id, `.sources/<id>` and the target of the link. */
export function sourceStatus(root: string) {
  return readSources(root).map(source => {
    const current = currentLink(source)
    const state = !current ? 'not linked' : existsSync(source.dir) ? current : `${current} (missing)`
    return `${source.id}\t${relative(root, source.dir)}\t${state}`
  })
}
