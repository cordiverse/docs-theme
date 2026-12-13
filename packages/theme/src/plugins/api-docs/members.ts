// The members of declarations that a directive of the declaration documents.

import type { DocsEntry } from '@cordisjs/docs-cli'
import { splitPath } from './anchor.ts'
import { primaryShape } from './signature.ts'

/** Kinds of entries that contain members and are documented as a whole by their directive. */
const DECLARATIONS = new Set<DocsEntry['kind']>(['class', 'interface', 'enum', 'namespace'])

export function isDeclaration(entry: DocsEntry) {
  return DECLARATIONS.has(entry.kind)
}

/** The id of the entry that an entry is a direct member of, such as `m:A.B` for `m:A.B#c`. */
export function ownerId(id: string) {
  const colon = id.indexOf(':')
  const parts = splitPath(id.slice(colon + 1))
  if (parts.length < 2) return
  const last = parts[parts.length - 1]
  return id.slice(0, id.length - last.sep.length - last.name.length)
}

/** An event: a member of an event map, which is dispatched rather than called. */
export function isEvent(entry: DocsEntry) {
  return !!entry.event
}

/**
 * Whether an entry is called: functions, methods, constructors, call signatures and members of
 * function types, except for events.
 */
export function isCalled(entry: DocsEntry) {
  return entry.kind === 'constructor' || (!isEvent(entry) && primaryShape(entry)?.kind === 'call')
}

/**
 * Groups of members in the order of the documentation:
 * - `constructor`: the constructor and construct signatures;
 * - `staticProperty`: static members that are not called, such as `Context.root`;
 * - `staticMethod`: called static members (see {@link isCalled}), such as `Fiber.is`;
 * - `property`: instance members that are not called;
 * - `method`: called instance members (see {@link isCalled}), call signatures first;
 * - `event`: events (see {@link isEvent}).
 */
export type MemberGroup = 'constructor' | 'staticProperty' | 'staticMethod' | 'property' | 'method' | 'event'

export function memberGroup(entry: DocsEntry): MemberGroup {
  const last = splitPath(entry.path).at(-1)!
  if (entry.kind === 'constructor' || (last.sep === '#' && last.name === 'new()')) return 'constructor'
  if (last.sep === '.') return isCalled(entry) ? 'staticMethod' : 'staticProperty'
  if (isEvent(entry)) return 'event'
  return isCalled(entry) ? 'method' : 'property'
}

const GROUPS: MemberGroup[] = ['constructor', 'staticProperty', 'staticMethod', 'property', 'method', 'event']

/** The key of a member within its group: call signatures first, then names in alphabetical order. */
function sortKey(entry: DocsEntry) {
  const name = splitPath(entry.path).at(-1)!.name
  if (name === '()') return ''
  return name.replace(/^\[|\]$|["']/g, '').toLowerCase()
}

const cache = new WeakMap<Map<string, { entry: DocsEntry }>, Map<string, DocsEntry[]>>()

/**
 * The members that the directive of a declaration lists, sorted by {@link MemberGroup} and then
 * by name. Only values are listed:
 * - type aliases are omitted, as the documentation shows no types by default;
 * - nested declarations are omitted, as their own directives document them;
 * - members tagged `@hidden` are omitted;
 * - members declared in module augmentations are omitted, as the pages of the modules that
 *   declare them document them with their own directives.
 *
 * The members of a declaration include the events of its event maps (`doc.events`), which are
 * selected by the same rules.
 *
 * The catalogs contain no internal or private members.
 */
export function listedMembers(owner: DocsEntry, entries: Map<string, { entry: DocsEntry }>) {
  let children = cache.get(entries)
  if (!children) {
    children = new Map()
    for (const { entry } of entries.values()) {
      const id = ownerId(entry.id)
      if (!id) continue
      children.set(id, [...children.get(id) ?? [], entry])
    }
    cache.set(entries, children)
  }
  const members = children
  const maps = (owner.doc?.events ?? []).filter(id => id !== owner.id)
  const events = maps.flatMap(id => members.get(id) ?? []).filter(isEvent)
  return [...members.get(owner.id) ?? [], ...events]
    .filter(entry => !entry.hidden && !entry.augmented && !isDeclaration(entry) && entry.kind !== 'type')
    .map(entry => ({ entry, group: GROUPS.indexOf(memberGroup(entry)), key: sortKey(entry) }))
    .sort((a, b) => a.group - b.group || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(item => item.entry)
}
