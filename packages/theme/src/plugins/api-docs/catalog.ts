import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { findAnchorConflicts } from './anchor.ts'
import type { DocsCatalog, DocsEntry } from '@cordisjs/docs-cli'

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
  const value = JSON.parse(text)
  if (value?.schema_version !== 1) throw new Error(`unsupported schema_version ${JSON.stringify(value?.schema_version)}, expected 1`)
  if (typeof value.entries !== 'object' || !value.entries) throw new Error('"entries" must be an object')
  return value
}

/**
 * Reads and merges the catalogs of the sources, in the given order. A source without a
 * catalog file provides no entries. Errors:
 * - an unreadable or invalid catalog, whose entries are omitted;
 * - an entry whose key differs from its `id`, which is omitted;
 * - an id provided by several sources, of which the first source is kept;
 * - ids sharing an anchor.
 */
export function loadCatalogs(sources: { id: string; dir: string }[]): Catalogs {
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
      entries.set(id, { entry, source: source.id })
    }
  }
  errors.push(...findAnchorConflicts(entries.keys()))
  return { entries, errors }
}
