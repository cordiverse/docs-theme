// Parsing of the normalized signatures of catalog entries into parameters and types.

import type { DocsEntry } from '@cordisjs/docs-cli'

export interface Param {
  /** The name as written; a destructuring pattern for a destructured parameter. */
  name: string
  type?: string
  optional: boolean
  rest: boolean
}

/** A signature that is called: a function, method, constructor or function-typed value. */
export interface CallShape {
  kind: 'call'
  params: Param[]
  returns?: string
}

/** A signature that holds a value: a property, variable or index signature. */
export interface ValueShape {
  kind: 'value'
  type?: string
}

/** The heritage clauses of a class or interface. */
export interface DeclarationShape {
  kind: 'declaration'
  extends: string[]
  implements: string[]
}

/** The aliased type of a type alias. */
export interface AliasShape {
  kind: 'alias'
  type: string
}

/** The members of an enum. */
export interface EnumShape {
  kind: 'enum'
  members: string[]
}

export type Shape = CallShape | ValueShape | DeclarationShape | AliasShape | EnumShape

const OPENERS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>' }
const CLOSERS = new Set(Object.values(OPENERS))

/**
 * Visits the characters of type text outside string literals, together with their bracket depth
 * (counting `()`, `[]`, `{}` and `<>`, where the `>` of `=>` closes nothing). Opening brackets
 * are visited at the outer depth, and closing brackets at the inner one. The visitor stops the
 * scan by returning `true`; the index of that character is returned, or -1.
 */
function scan(text: string, visit: (index: number, depth: number) => boolean | void, start = 0) {
  let depth = 0
  for (let index = start; index < text.length; index++) {
    const ch = text[index]
    if (ch === '"' || ch === '\'' || ch === '`') {
      const end = closingQuote(text, index)
      // String literals are visited as their first character.
      if (visit(index, depth)) return index
      index = end
      continue
    }
    if (ch === '>' && text[index - 1] === '=') {
      if (visit(index, depth)) return index
      continue
    }
    if (ch in OPENERS) {
      if (visit(index, depth)) return index
      depth++
      continue
    }
    if (CLOSERS.has(ch) && depth) depth--
    if (visit(index, depth)) return index
  }
  return -1
}

function closingQuote(text: string, start: number) {
  const quote = text[start]
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === '\\') index++
    else if (text[index] === quote) return index
  }
  return text.length - 1
}

/** Index of the bracket closing the one at `open`, or -1. */
function matching(text: string, open: number) {
  let result = -1
  scan(text, (index, depth) => {
    if (index > open && depth === 0 && CLOSERS.has(text[index])) {
      result = index
      return true
    }
  }, open)
  return result
}

/** Splits text at a separator outside brackets and string literals. */
function splitTop(text: string, separator: string) {
  const parts: string[] = []
  let last = 0
  scan(text, (index, depth) => {
    if (depth || !text.startsWith(separator, index)) return
    parts.push(text.slice(last, index))
    last = index + separator.length
  })
  parts.push(text.slice(last))
  return parts.map(part => part.trim())
}

/** Index of the first occurrence of a pattern outside brackets and string literals, or -1. */
function findTop(text: string, test: (index: number) => boolean) {
  return scan(text, (index, depth) => !depth && test(index))
}

/** Collapses the whitespace of multi-line type text, such as object literal types. */
export function collapse(type: string) {
  return type.replace(/\s+/g, ' ').trim()
}

/**
 * Removes `undefined` from a union, which an optional parameter or property implies, together
 * with the parentheses enclosing a single remaining member, such as `(() => void) | undefined`.
 */
function dropUndefined(type: string) {
  const members = splitTop(type, '|')
  const rest = members.filter(member => member !== 'undefined')
  if (!rest.length || rest.length === members.length) return type
  return rest.length === 1 ? unwrap(rest[0]) : rest.join(' | ')
}

/**
 * The end of the type of an optional member or parameter that starts at `start`: the first
 * `,`, `;` or line break outside brackets and string literals, or the closing bracket of the
 * enclosing parameter list or object type.
 */
function typeEnd(text: string, start: number) {
  let depth = 0
  for (let index = start; index < text.length; index++) {
    const ch = text[index]
    if (ch === '"' || ch === '\'' || ch === '`') index = closingQuote(text, index)
    else if (ch === '>' && text[index - 1] === '=') continue
    else if (ch in OPENERS) depth++
    else if (CLOSERS.has(ch)) {
      if (!depth) return index
      depth--
    } else if (!depth && (ch === ',' || ch === ';' || ch === '\n')) return index
  }
  return text.length
}

/**
 * Removes the `undefined` that optional members and parameters imply from their types within
 * type text, at any depth, such as `(listener?: ((...args: any[]) => any) | undefined) => void`
 * to `(listener?: (...args: any[]) => any) => void`.
 */
export function dropOptionalUndefined(text: string): string {
  let result = '', last = 0
  for (let index = 0; index < text.length; index++) {
    const ch = text[index]
    if (ch === '"' || ch === '\'' || ch === '`') {
      index = closingQuote(text, index)
      continue
    }
    if (ch !== '?' || text[index + 1] !== ':') continue
    const start = index + 2, end = typeEnd(text, start)
    const segment = text.slice(start, end)
    const type = segment.trim()
    if (type) {
      const lead = segment.slice(0, segment.indexOf(type))
      const trail = segment.slice(segment.indexOf(type) + type.length)
      result += text.slice(last, start) + lead + dropUndefined(dropOptionalUndefined(type)) + trail
      last = end
    }
    index = end - 1
  }
  return result + text.slice(last)
}

const TOP_TYPES = new Set(['any', 'unknown'])

/**
 * Removes the trailing type arguments within type text, at any depth, that are `any` or
 * `unknown` and equal to the defaults of their type parameters, together with the brackets of a
 * list left empty, such as `Fiber<any>` to `Fiber` for `class Fiber<T = any>`.
 *
 * @param defaults - the defaults of the type parameters of generic types by name, with `null`
 *   for a parameter without a default (see {@link DocsEntry.typeDefaults})
 */
export function dropTopArguments(text: string, defaults: Record<string, (string | null)[]> = {}): string {
  let result = '', last = 0
  scan(text, (index) => {
    if (index < last || text[index] !== '<') return
    const name = text.slice(0, index).match(/[\w$]+(?:\.[\w$]+)*$/)?.[0]
    const close = matching(text, index)
    if (!name || close < 0) return
    const original = splitTop(text.slice(index + 1, close), ',')
    const args = original.map(arg => dropTopArguments(arg, defaults))
    const params = Object.hasOwn(defaults, name) ? defaults[name] : []
    while (args.length && TOP_TYPES.has(args.at(-1)!) && params[args.length - 1] === args.at(-1)) args.pop()
    const changed = args.length < original.length || args.some((arg, i) => arg !== original[i])
    // An unchanged list is kept as written.
    result += text.slice(last, index) + (!changed ? text.slice(index, close + 1) : args.length ? `<${args.join(', ')}>` : '')
    last = close + 1
  })
  return result + text.slice(last)
}

/** Removes the parentheses enclosing a whole type. */
function unwrap(type: string) {
  while (type.startsWith('(') && matching(type, 0) === type.length - 1) type = type.slice(1, -1).trim()
  return type
}

function parseParam(text: string): Param | undefined {
  const rest = text.startsWith('...')
  if (rest) text = text.slice(3).trim()
  const colon = findTop(text, index => text[index] === ':')
  let name = colon < 0 ? text : text.slice(0, colon).trim()
  const optional = name.endsWith('?')
  if (optional) name = name.slice(0, -1).trim()
  // The `this` parameter declares the receiver and is not passed.
  if (name === 'this') return
  let type = colon < 0 ? undefined : dropOptionalUndefined(collapse(text.slice(colon + 1)))
  if (type && optional) type = dropUndefined(type)
  return { name, type, optional, rest }
}

/**
 * Parses a call signature: `name<T>(params): R`, `(params): R`, `new (params): R` or the
 * function type `(params) => R`. Returns `undefined` when the text has no parameter list.
 *
 * @param arrow - whether the return type follows `=>` (function types) instead of `:`
 */
function parseCall(text: string, arrow: boolean): CallShape | undefined {
  text = text.trim().replace(/;$/, '')
  const open = findTop(text, index => text[index] === '(')
  if (open < 0) return
  const close = matching(text, open)
  if (close < 0) return
  const after = text.slice(close + 1).trim()
  const marker = arrow ? '=>' : ':'
  if (arrow ? !after.startsWith(marker) : after && !after.startsWith(marker)) return
  const inner = text.slice(open + 1, close).trim()
  const params = inner ? splitTop(inner, ',').filter(Boolean).map(parseParam).filter(param => !!param) : []
  const returns = after ? dropOptionalUndefined(collapse(after.slice(marker.length))) : undefined
  return { kind: 'call', params, returns }
}

/** Parses a function type such as `(a: A) => R` or `(<T>(a: T) => R) | undefined`. */
export function parseFunctionType(type: string): CallShape | undefined {
  const inner = unwrap(dropUndefined(type.trim()))
  if (!inner.startsWith('(') && !inner.startsWith('<')) return
  return parseCall(inner, true)
}

const MODIFIERS = /^(?:(?:readonly|static|abstract|declare|const|let|var|async|accessor)\s+)*/

/** Parses `name?: type`, where the name may be an identifier, a string literal or `[...]`. */
function parseValue(text: string): ValueShape {
  text = text.trim().replace(/;$/, '')
  const alias = text.match(/^export\s+default\s+([\w$.]+)$/)
  if (alias) return { kind: 'value', type: `typeof ${alias[1]}` }
  text = text.replace(MODIFIERS, '')
  const colon = findTop(text, index => text[index] === ':')
  if (colon < 0) return { kind: 'value' }
  const optional = text.slice(0, colon).trim().endsWith('?')
  const type = dropOptionalUndefined(collapse(text.slice(colon + 1)))
  return { kind: 'value', type: optional ? dropUndefined(type) : type }
}

/**
 * The type of a field of an interface, without the `undefined` that an optional field implies:
 * the type of a property, such as `boolean` for `prepend?: boolean | undefined`, or the
 * signature of a method without its name, such as `(value: string): string`.
 */
export function fieldType(member: DocsEntry) {
  const line = member.signature.split('\n')[0]
  if (member.kind === 'property') return parseValue(line).type
  const text = line.replace(MODIFIERS, '')
  return text.startsWith(member.name) ? dropOptionalUndefined(text.slice(member.name.length).replace(/^\?/, '')) : undefined
}

const DECLARATION = /^(?:export\s+)?(?:declare\s+)?(?:abstract\s+)?(?:class|interface|namespace)\b/

/**
 * Parses the heads of the merged declarations of a class or interface, such as
 * `class X<T> extends A implements B, C` and `interface X extends A, B`, each starting a line.
 * The heritage clauses of all heads are combined.
 */
function parseDeclaration(text: string): DeclarationShape {
  const shape: DeclarationShape = { kind: 'declaration', extends: [], implements: [] }
  const list = (clause?: string) => clause ? splitTop(clause, ',').map(collapse) : []
  const heads: string[] = []
  for (const line of text.split('\n')) {
    if (DECLARATION.test(line.trim()) || !heads.length) heads.push(line)
    else heads[heads.length - 1] += '\n' + line
  }
  for (const head of heads) {
    const [base, implemented] = splitTop(head, ' implements ')
    shape.extends.push(...list(splitTop(base, ' extends ')[1]))
    shape.implements.push(...list(implemented))
  }
  return shape
}

/** The width above which {@link aliasCode} breaks the members of a union onto lines of their own. */
const CODE_WIDTH = 80

/**
 * The declaration of a type alias as code, from its signature: without the lines of a merged
 * namespace and the trailing `;`, and with the members of a top-level union on lines of their own
 * when the declaration is wider than {@link CODE_WIDTH}, such as
 * `type Component<T = any> =\n  | Component.Function<T>\n  | Component.Constructor<T>`.
 */
export function aliasCode(signature: string) {
  const text = signature.split('\n').filter(line => line.trim() !== 'namespace').join('\n').trim().replace(/;$/, '')
  const equals = findTop(text, index => text[index] === '=' && text[index + 1] !== '>')
  if (equals < 0 || text.length <= CODE_WIDTH || text.includes('\n')) return text
  const members = splitTop(text.slice(equals + 1), '|').filter(Boolean)
  if (members.length < 2) return text
  return `${text.slice(0, equals).trimEnd()} =\n${members.map(member => `  | ${member}`).join('\n')}`
}

function parseAlias(text: string): AliasShape | undefined {
  const equals = findTop(text, index => text[index] === '=' && text[index + 1] !== '>')
  if (equals < 0) return
  return { kind: 'alias', type: collapse(text.slice(equals + 1).replace(/;\s*$/, '')) }
}

function parseEnum(text: string): EnumShape {
  const open = text.indexOf('{')
  const close = text.lastIndexOf('}')
  if (open < 0 || close < open) return { kind: 'enum', members: [] }
  return { kind: 'enum', members: splitTop(text.slice(open + 1, close), ',').filter(Boolean).map(collapse) }
}

/**
 * Parses one signature line of an entry into its shape, by the kind of the entry:
 * - functions, methods, constructors, and call and construct signatures are calls;
 * - properties, variables and index signatures are values, unless their type is a function
 *   type, in which case they are calls with the parameters and return type of that type;
 * - classes and interfaces are declarations, type aliases are aliases, and enums are enums.
 *
 * The parameters of a call that the catalog marks hidden (`hiddenParams`) are omitted.
 */
export function parseSignature(entry: DocsEntry, signature: string): Shape | undefined {
  const shape = parseShape(entry, signature)
  // The parameters tagged `@hidden` are omitted.
  const hidden = entry.overloads ? entry.overloads.find(overload => overload.signature === signature)?.hiddenParams : entry.hiddenParams
  if (shape?.kind !== 'call' || !hidden?.length) return shape
  return { ...shape, params: shape.params.filter(param => !hidden.includes(param.name)) }
}

function parseShape(entry: DocsEntry, signature: string): Shape | undefined {
  // A class, interface or variable merged with a namespace carries a trailing `namespace` line.
  const text = signature.replace(/\n\s*namespace\s*$/, '').trim()
  switch (entry.kind) {
    case 'function':
      return parseCall(text.replace(/^(?:export\s+default\s+)?(?:declare\s+)?(?:async\s+)?function\b\s*/, ''), false)
    case 'method':
    case 'constructor':
      return parseCall(text.replace(MODIFIERS, ''), false)
    case 'signature':
      if (/^(?:new\s*)?[(<]/.test(text)) return parseCall(text.replace(/^new\s*/, ''), false)
      return toCall(parseValue(text))
    case 'property':
      return toCall(parseValue(text))
    case 'variable':
      // A variable merged with a type alias or an interface carries its declaration on later lines.
      return toCall(parseValue(text.replace(/\n(?:type|interface)\b[^]*$/, '')))
    case 'class':
    case 'interface':
      return parseDeclaration(text)
    case 'type':
      return parseAlias(text)
    case 'enum':
      return parseEnum(text)
  }
}

function toCall(value: ValueShape): Shape {
  return (value.type && parseFunctionType(value.type)) || value
}

/**
 * The shape of the first signature of an entry that is not hidden, which determines whether the entry is called
 * and the parameters shown in its heading. Without overloads, the signature of an entry is a
 * single signature, which may span several lines.
 */
export function primaryShape(entry: DocsEntry) {
  return parseSignature(entry, entry.overloads?.find(overload => !overload.hidden)?.signature ?? entry.signature)
}
