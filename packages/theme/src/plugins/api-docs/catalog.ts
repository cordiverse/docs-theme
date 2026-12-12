import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { findAnchorConflicts } from './anchor.ts'
import { headingAnchors } from './render.ts'
import { parseCatalog, type DocsCatalog, type DocsEntry } from '@cordisjs/docs-cli'

/** Path of a source's catalog relative to its content directory. */
export const CATALOG_PATH = '.release/api-catalog.json'

/** The catalog file of a source. */
export function catalogFile(source: { dir: string }) {
  return join(source.dir, CATALOG_PATH)
}

export interface CatalogEntry {
  entry: DocsEntry
  /** Identifier of the source providing the entry. */
  source: string
  /** The permanent URL of the declaration of the entry on GitHub, if the repository of the source is known (see {@link sourceUrl}). */
  url?: string
}

/**
 * The permanent URL of the declaration of an entry on GitHub, at the commit of its catalog, such as
 * `https://github.com/cordiverse/cordis/blob/<commit>/packages/core/src/fiber.ts#L589-L671`.
 * The fragment selects the lines of the declaration, or its first line when the catalog has no
 * last line or the declaration occupies one line.
 */
export function sourceUrl(repo: string, commit: string, entry: Pick<DocsEntry, 'file' | 'line' | 'endLine'>) {
  const path = entry.file.split('/').map(encodeURIComponent).join('/')
  const lines = entry.endLine && entry.endLine > entry.line ? `L${entry.line}-L${entry.endLine}` : `L${entry.line}`
  return `https://github.com/${repo}/blob/${commit}/${path}#${lines}`
}

export interface Catalogs {
  /** Entries of all sources by id. */
  entries: Map<string, CatalogEntry>
  /** Invalid catalogs, duplicate ids and anchor conflicts. */
  errors: string[]
}

function readCatalog(file: string): DocsCatalog | undefined {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error: any) {
    // A source without a catalog provides no entries.
    if (error?.code === 'ENOENT') return
    throw error
  }
  return parseCatalog(JSON.parse(text))
}

/**
 * Reads and merges the catalogs of the sources, in the given order. A source without a
 * catalog file provides no entries. The entries of a source with a GitHub repository (`repo`)
 * link to their declarations at the commit of the catalog (see {@link sourceUrl}). Errors:
 * - an unreadable or invalid catalog, whose entries are omitted;
 * - an entry whose key differs from its `id`, which is omitted;
 * - an id provided by several sources, of which the first source is kept;
 * - ids sharing an anchor, including the anchors of the headings of signature groups.
 */
export function loadCatalogs(sources: { id: string; dir: string; repo?: string }[]): Catalogs {
  const entries = new Map<string, CatalogEntry>()
  const errors: string[] = []
  for (const source of sources) {
    const file = catalogFile(source)
    let catalog: DocsCatalog | undefined
    try {
      catalog = readCatalog(file)
    } catch (error) {
      errors.push(`${file}: ${error instanceof Error ? error.message : error}`)
      continue
    }
    if (!catalog) continue
    for (const [id, entry] of Object.entries(catalog.entries)) {
      if (entry?.id !== id) {
        errors.push(`${file}: entry "${id}" has the id "${entry?.id}"`)
        continue
      }
      const existing = entries.get(id)
      if (existing) {
        errors.push(`API entry "${id}" is provided by both source "${existing.source}" and source "${source.id}"`)
        continue
      }
      const url = source.repo && catalog.source_commit ? sourceUrl(source.repo, catalog.source_commit, entry) : undefined
      entries.set(id, { entry, source: source.id, ...(url ? { url } : {}) })
    }
  }
  errors.push(...findAnchorConflicts(entries.keys(), id => headingAnchors(entries.get(id)!.entry)))
  return { entries, errors }
}
