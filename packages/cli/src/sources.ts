import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Node } from 'yaml'
import { YamlFile } from './yaml.ts'

/** VitePress source directory, relative to the site root. */
export const SRC_DIR = 'docs'

/** Directory of the source content directories, relative to the site root. */
export const SOURCES_DIR = '.sources'

/** Site configuration file, relative to the site root. */
export const SITE_FILE = 'site.yaml'

/** Identifier of the site's own pages in `doc:` links. */
export const SITE = 'site'

/** GitHub repository of the site. */
export const SITE_REPO = 'cordiverse/docs'

export interface Source {
  /** Identifier in `doc:` links and fragment references. */
  id: string
  /** GitHub repository, such as `cordiverse/cordis`. */
  repo: string
  /** Branch checked out in CI. */
  branch: string
  /** Content directory inside the repository. */
  path: string
  /** Absolute path of `.sources/<id>`, which refers to the content directory. */
  dir: string
  /** Mount URLs (starting and ending with `/`) by fragment name. */
  mounts: Map<string, { url: string; line: number }>
  /** Line of the source in `site.yaml`. */
  line: number
}

const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const REPO = /^[\w.-]+\/[\w.-]+$/
const SEGMENT = /^[\w.-]+$/

export const isPathSegments = (value: string) => value.split('/').every(part => SEGMENT.test(part) && part !== '.' && part !== '..')

/** A URL path starting and ending with `/`, other than the root. */
const isMountUrl = (url: string) => /^\/.+\/$/.test(url) && isPathSegments(url.slice(1, -1))

/** Parses the `sources` map of `site.yaml`; errors are recorded in `yaml`. */
export function parseSources(yaml: YamlFile, node: Node | null, root: string): Source[] {
  const sources: Source[] = []
  for (const [id, { key, value }] of yaml.map(node, '"sources"') ?? []) {
    if (!ID.test(id) || id === SITE) {
      yaml.error(key, `invalid source identifier "${id}", expected kebab-case other than "${SITE}"`)
      continue
    }
    const count = yaml.errors.length
    const fields = yaml.map(value, `source "${id}"`, ['repo', 'branch', 'path', 'mounts'])
    if (!fields || yaml.errors.length > count) continue
    const repo = yaml.string(fields.get('repo')?.value ?? value, `"repo" of source "${id}"`)
    const branch = fields.has('branch') ? yaml.string(fields.get('branch')!.value, `"branch" of source "${id}"`) : 'main'
    const rawPath = yaml.string(fields.get('path')?.value ?? value, `"path" of source "${id}"`)
    if (repo === undefined || branch === undefined || rawPath === undefined) continue
    if (!REPO.test(repo)) {
      yaml.error(fields.get('repo')!.value, `invalid repo "${repo}", expected <owner>/<name>`)
      continue
    }
    const path = rawPath.replace(/^\.\/|\/$/g, '')
    if (!path || !isPathSegments(path)) {
      yaml.error(fields.get('path')!.value, `invalid path "${rawPath}"`)
      continue
    }
    const mounts = new Map<string, { url: string; line: number }>()
    const mountNode = fields.get('mounts')
    for (const [fragment, { key: fragmentKey, value: urlNode }] of (mountNode && yaml.map(mountNode.value, `"mounts" of source "${id}"`)) ?? []) {
      const url = yaml.string(urlNode, `the mount of ${id}:${fragment}`)
      if (url === undefined) continue
      if (!SEGMENT.test(fragment)) {
        yaml.error(fragmentKey, `invalid fragment name "${fragment}"`)
      } else if (!isMountUrl(url)) {
        yaml.error(urlNode, `invalid mount "${url}", expected a URL path other than / starting and ending with /`)
      } else {
        mounts.set(fragment, { url, line: yaml.line(urlNode) })
      }
    }
    sources.push({ id, repo, branch, path, dir: resolve(root, SOURCES_DIR, id), mounts, line: yaml.line(key) })
  }
  return sources
}

/**
 * Reads the sources declared in `site.yaml` under the site root.
 *
 * @throws an error listing the invalid sources with their locations
 */
export function readSources(root: string): Source[] {
  const yaml = new YamlFile(SITE_FILE, readFileSync(resolve(root, SITE_FILE), 'utf8'))
  if (yaml.errors.length) throw new Error(yaml.errors.join('\n'))
  const node = yaml.map(yaml.root, SITE_FILE)?.get('sources')
  const sources = node ? parseSources(yaml, node.value, root) : []
  if (yaml.errors.length) throw new Error(yaml.errors.join('\n'))
  return sources
}
