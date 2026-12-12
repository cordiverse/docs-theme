// The documentation catalog format consumed by the site and the Twoslash generator.
// Source: api-catalog/packages/core/src/types.ts (`DocsCatalog`, schema version 1).

export type Stability = 'stable' | 'experimental' | 'deprecated' | 'internal'

export type EventMode = 'emit' | 'parallel' | 'serial' | 'bail' | 'waterfall'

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
  mode?: EventMode
  tags?: ApiDocTag[]
}

export interface ApiOverload {
  /** One line of {@link DocsEntry.signature}. */
  signature: string
  /** Omitted for overloads without their own JSDoc content. */
  doc?: ApiDoc
}

export interface ApiEnumMember {
  name: string
  /** The initializer as written, such as `'host-module'`; absent for an implicit value. */
  value?: string
  stability: Exclude<Stability, 'internal'>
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
  file: string
  line: number
  stability: Stability
  tag?: Exclude<Stability, 'stable'>
  /** Whether the entry is tagged `@hidden`, which omits it from the members listed by its container. */
  hidden?: boolean
  /** Normalized signature; overloads occupy one line each. */
  signature: string
  /** Public overloads in declaration order, present when the entry has several. */
  overloads?: ApiOverload[]
  /** The non-internal members of an enum, in declaration order. */
  members?: ApiEnumMember[]
  inherited?: boolean
  defaultOnly?: boolean
  doc?: ApiDoc
}

export interface DocsCatalog {
  schema_version: 1
  source_commit: string
  entries: Record<string, DocsEntry>
}

/** Path of the documentation catalog relative to a content directory. */
export const CATALOG_PATH = '.release/api-catalog.json'
