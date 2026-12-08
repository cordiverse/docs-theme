import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { skipDirectory, type DocsConfig, type SidebarEntry } from './config.ts'

function listPages(dir: string, prefix = ''): string[] {
  let names: string[]
  try {
    names = readdirSync(dir).sort()
  } catch {
    return []
  }
  return names.flatMap(name => {
    if (skipDirectory(name)) return []
    const path = join(dir, name)
    let stat
    try {
      stat = statSync(path)
    } catch {
      return []
    }
    if (stat.isDirectory()) return listPages(path, `${prefix}${name}/`)
    return name.endsWith('.md') ? [`${prefix}${name}`] : []
  })
}

function* walkEntries(entries: SidebarEntry[]): Generator<SidebarEntry> {
  for (const entry of entries) {
    yield entry
    if (entry.kind === 'group' || entry.kind === 'link') yield* walkEntries(entry.items)
  }
}

/**
 * Checks the given fragments of a source against its content directory:
 * - every referenced page exists;
 * - every `.md` file under a fragment directory, except in hidden directories and
 *   `node_modules`, is referenced exactly once in that fragment.
 */
export function validateFragments(config: DocsConfig, fragments: string[]) {
  const errors: string[] = []
  for (const [name, { entries, line }] of config.fragments) {
    if (!fragments.includes(name)) continue
    const dir = join(config.source.dir, name)
    const pages = new Set(listPages(dir))
    const seen = new Map<string, number>()
    for (const entry of walkEntries(entries)) {
      if (entry.kind !== 'page' && entry.kind !== 'link') continue
      const where = `${config.file}:${entry.line}`
      const previous = seen.get(entry.path)
      if (previous !== undefined) {
        errors.push(`${where}: ${name}/${entry.path} is already listed at line ${previous}`)
        continue
      }
      seen.set(entry.path, entry.line)
      if (!pages.has(entry.path)) errors.push(`${where}: ${name}/${entry.path} does not exist`)
    }
    for (const page of pages) {
      if (!seen.has(page)) errors.push(`${config.file}:${line}: ${name}/${page} is not listed in fragment "${name}"`)
    }
  }
  return errors
}
