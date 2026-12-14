// The documentation catalog format consumed by the site and the Twoslash generator.
// Source: api-catalog/packages/core/src/types.ts (`DocsCatalog`, schema version 2).

/** The stability of an entry, which is independent of its deprecation. */
export type Stability = 'stable' | 'experimental' | 'internal'

/** The method that dispatches an event, declared by `@dispatch`. */
export type EventDispatch = 'emit' | 'emitAsync' | 'bail' | 'bailAsync' | 'cascade'

export type ApiKind =
  | 'class'
  | 'interface'
  | 'namespace'
  | 'type'
  | 'enum'
  | 'function'
  | 'variable'
  | 'constructor'
  | 'method'
  | 'property'
  | 'signature'

export interface ApiDocParam {
  /** The parameter name as written, which may be a dotted path such as `options.timeout`. */
  name: string
  /** The description in Markdown. */
  text: string
}

export interface ApiDocTag {
  /** The tag name without `@`, such as `throws`. */
  name: string
  /** The content of the tag in Markdown; empty when the tag carries no content. */
  text: string
}

/** The documentation of an entry or overload. Markdown fields may contain `[label](api:<entry id>)` links. */
export interface ApiDoc {
  summary?: string
  remarks?: string
  params?: ApiDocParam[]
  returns?: string
  see?: string[]
  /** The message of the `@deprecated` tag. */
  deprecated?: string
  examples?: string[]
  dispatch?: EventDispatch
  /** The name of the instances of a class or interface, declared by `@instance`, such as `ctx` for `Context`. */
  instance?: string
  /** The name under which an entry is shown, declared by `@rename`, which replaces the last segment of its path, such as `std.timer`. */
  rename?: string
  /** The types expanded by the `@expandType` tags, in source order. */
  expands?: ApiDocExpand[]
  /** The expansion of a type alias or interface declared by its own `@expand` tag, which applies to every entry that refers to it. */
  expand?: ApiDocExpand
  /** The ids of the types whose own `@expand` tags the entry ignores (`@preventExpand`). */
  preventExpands?: string[]
  /** The ids of the event maps of a class or interface, whose members are its events (see {@link DocsEntry.event}). */
  events?: string[]
  tags?: ApiDocTag[]
}

/**
 * How an expanded type is shown:
 * - `code`: the declaration of the type in a code block;
 * - `list`: the fields of an interface below the parameter of that type;
 * - `section`: the interface and its members under headings of their own.
 */
export type ExpandMode = 'code' | 'list' | 'section'

export interface ApiDocExpand {
  /** The identifier of the type alias or interface, such as `cordis:Fiber.Settled`. */
  id: string
  /** How the type is shown. Catalogs of earlier versions omit it, which means `code`. */
  mode?: ExpandMode
  /** The source text of its declarations. */
  code: string
}

export interface ApiOverload {
  /** One line of {@link DocsEntry.signature}. */
  signature: string
  /** Omitted for overloads without their own JSDoc content. */
  doc?: ApiDoc
  /** Whether the overload is tagged `@deprecated` while the entry is not deprecated as a whole. */
  deprecated?: boolean
  /** Whether the overload is tagged `@hidden`, which omits its signature; its documentation still applies. */
  hidden?: boolean
  /** The trailing parameters tagged `@hidden`, which the documentation omits. */
  hiddenParams?: string[]
}

export interface ApiEnumMember {
  name: string
  /** The initializer as written, such as `'host-module'`; absent for an implicit value. */
  value?: string
  stability: Exclude<Stability, 'internal'>
  /** Whether the member or the enum is tagged with `@deprecated`. */
  deprecated?: boolean
  /** Whether the member is tagged `@hidden`, which omits it from the documentation. */
  hidden?: boolean
  doc?: ApiDoc
}

export interface DocsEntry {
  /** Identifier, such as `cordis:Context#use`. */
  id: string
  /** Module specifier of the entry point, such as `cordis`. */
  module: string
  package?: string
  /** Path within the module, such as `Context#use` (instance member) or `Service.init` (static member). */
  path: string
  name: string
  kind: ApiKind
  /** The file of the primary declaration, relative to the root of the repository. */
  file: string
  /** The 1-based first line of the primary declaration. */
  line: number
  /**
   * The 1-based last line of the primary declaration, including the overloads and the
   * implementation that directly follow it. Catalogs of earlier versions omit it.
   */
  endLine?: number
  stability: Stability
  tag?: Exclude<Stability, 'stable'>
  /**
   * Whether the entry or one of its containers is tagged with `@deprecated`. An overloaded
   * callable is deprecated when all of its overloads are; otherwise its deprecated overloads
   * are marked (see {@link ApiOverload.deprecated}).
   */
  deprecated?: boolean
  /** Whether the entry is tagged `@hidden`, which omits it from the members listed by its container. */
  hidden?: boolean
  /**
   * Whether the member is declared in a module augmentation (`declare module`), such as
   * `Context#fiber` declared in `fiber.ts`, which omits it from the members listed by its container.
   */
  augmented?: boolean
  /** Whether the entry is an event: a member of an event map, which is dispatched rather than called. */
  event?: boolean
  /** The id of the member that an inherited member is expanded from, such as `@cordisjs/timer:TimerService#timeout` for `cordis:Context#timeout`. */
  origin?: string
  /** Normalized signature; overloads occupy one line each. */
  signature: string
  /** The names in {@link signature} that refer to entries or enum members, mapped to their identifiers. */
  references?: Record<string, string>
  /**
   * The defaults of the type parameters of the generic types named in the signature with type
   * arguments, by name as written, with `null` for a parameter without a default, such as
   * `{ "Fiber": ["any"] }`.
   */
  typeDefaults?: Record<string, (string | null)[]>
  /** The trailing parameters of the signature of an entry without overloads tagged `@hidden`, which the documentation omits. */
  hiddenParams?: string[]
  /** Public overloads in declaration order, present when the entry has several. */
  overloads?: ApiOverload[]
  /** The non-internal members of an enum, in declaration order. */
  members?: ApiEnumMember[]
  inherited?: boolean
  defaultOnly?: boolean
  doc?: ApiDoc
}

export interface DocsCatalog {
  schema_version: 2
  source_commit: string
  entries: Record<string, DocsEntry>
}

/** Path of the documentation catalog relative to a content directory. */
export const CATALOG_PATH = '.release/api-catalog.json'

/**
 * Validates a parsed catalog and converts it to the current schema. A catalog of schema
 * version 1 represents deprecation as the stability `deprecated`, which becomes the
 * `deprecated` flag of an entry with the stability `stable`.
 */
export function parseCatalog(value: any): DocsCatalog {
  const version = value?.schema_version
  if (version !== 1 && version !== 2) throw new Error(`unsupported schema_version ${JSON.stringify(version)}, expected 1 or 2`)
  if (typeof value.entries !== 'object' || !value.entries) throw new Error('"entries" must be an object')
  if (version === 2) return value
  const upgrade = <T extends { stability: string; tag?: string; deprecated?: boolean }>(item: T): T => {
    if (item?.stability !== 'deprecated') return item
    const { tag, ...rest } = item
    return { ...rest, stability: 'stable', deprecated: true, ...(tag && tag !== 'deprecated' ? { tag } : {}) } as T
  }
  const entries: Record<string, DocsEntry> = {}
  for (const [id, entry] of Object.entries<any>(value.entries)) {
    entries[id] = entry && upgrade({ ...entry, ...(entry.members ? { members: entry.members.map(upgrade) } : {}) })
  }
  return { ...value, schema_version: 2, entries }
}
