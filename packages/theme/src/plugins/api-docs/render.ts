// Rendering of API entries as Markdown. All presentation choices are made in this module.

import { entryAnchor } from './anchor.ts'
import { atxLevel, fenceTracker, longestRun } from './markdown.ts'
import type { ApiDoc, DocsEntry } from '@cordisjs/docs-cli'

/** Labels of the generated sections. */
export const LABELS = {
  deprecated: 'Deprecated',
  parameters: 'Parameters',
  returns: 'Returns',
  mode: 'Dispatch mode',
  example: 'Example',
  examples: 'Examples',
  see: 'See also',
}

/** Badges appended to the heading, by stability. */
export const BADGES: Partial<Record<DocsEntry['stability'], string>> = {
  experimental: '<Badge type="warning" text="experimental" />',
  deprecated: '<Badge type="danger" text="deprecated" />',
}

/** Language of signature code blocks, and of examples written without a code fence. */
export const CODE_LANG = 'ts'

/** An event declared on an `Events` interface, which is dispatched rather than called. */
export function isEvent(entry: DocsEntry) {
  return !!entry.doc?.mode || /(?:^|\.)Events#/.test(entry.path)
}

/**
 * The name of an entry in its heading and in autolinks:
 * - constructors: `new <Class>()`;
 * - events: the path, such as `Events#"cli/error"`;
 * - functions and methods: the path followed by `()`, such as `Context#use()`;
 * - others: the path, with `#` before instance members and `.` before static members.
 */
export function displayName(entry: DocsEntry) {
  if (entry.kind === 'constructor') return `new ${entry.path.replace(/#constructor$/, '')}()`
  if (isEvent(entry)) return entry.path
  if (entry.kind === 'function' || entry.kind === 'method') return `${entry.path}()`
  return entry.path
}

/** Formats text as an inline code span. */
export function inlineCode(text: string) {
  const ticks = '`'.repeat(longestRun(text, '`') + 1)
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return `${ticks}${pad}${text}${pad}${ticks}`
}

/** Formats code as a fenced code block. */
export function codeBlock(code: string, lang = CODE_LANG) {
  const fence = '`'.repeat(Math.max(3, longestRun(code, '`') + 1))
  return `${fence}${lang}\n${code}\n${fence}`
}

/** The heading line of an entry, with its badge and explicit anchor. */
export function renderHeading(entry: DocsEntry, level: number) {
  const badge = BADGES[entry.stability]
  return `${'#'.repeat(level)} ${inlineCode(displayName(entry))}${badge ? ' ' + badge : ''} {#${entryAnchor(entry.id)}}`
}

/**
 * Shifts the ATX headings of documentation text so that the highest one has level `min`,
 * keeping their relative levels and clamping them to 6. Headings in code blocks are kept.
 */
export function shiftHeadings(text: string, min: number) {
  const lines = text.split('\n')
  const fences = fenceTracker()
  const headings = lines.map(line => fences.next(line) ? 0 : atxLevel(line))
  const top = Math.min(...headings.filter(Boolean))
  if (!Number.isFinite(top) || top >= min) return text
  return lines.map((line, index) => {
    if (!headings[index]) return line
    const level = Math.min(6, headings[index] + min - top)
    return line.replace(/^ {0,3}#+/, '#'.repeat(level))
  }).join('\n')
}

/** Indents the continuation lines of a list item. */
function listItem(text: string) {
  return '- ' + text.split('\n').map((line, index) => index && line ? '  ' + line : line).join('\n')
}

function capitalize(name: string) {
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** A container with a fence longer than any colon run in its content. */
function container(type: string, title: string, content: string) {
  const fence = ':'.repeat(Math.max(3, longestRun(content, ':') + 1))
  return `${fence} ${type} ${title}\n${content}\n${fence}`
}

/**
 * Renders documentation as Markdown blocks, in this order: deprecation warning, summary,
 * remarks, parameters, return value, dispatch mode, examples, `@see` references, other tags.
 *
 * @param level - heading level of the entry; headings in the text are placed below it
 */
export function renderDoc(doc: ApiDoc, level: number): string[] {
  const text = (value: string) => shiftHeadings(value.trim(), Math.min(6, level + 1))
  const blocks: string[] = []
  if (doc.deprecated) blocks.push(container('warning', LABELS.deprecated, text(doc.deprecated)))
  if (doc.summary) blocks.push(text(doc.summary))
  if (doc.remarks) blocks.push(text(doc.remarks))
  if (doc.params?.length) {
    blocks.push(`**${LABELS.parameters}**`)
    blocks.push(doc.params.map(param => listItem(`${inlineCode(param.name)} — ${text(param.text)}`)).join('\n'))
  }
  if (doc.returns) blocks.push(`**${LABELS.returns}:** ${text(doc.returns)}`)
  if (doc.mode) blocks.push(`**${LABELS.mode}:** ${inlineCode(doc.mode)}`)
  if (doc.examples?.length) {
    blocks.push(`**${doc.examples.length > 1 ? LABELS.examples : LABELS.example}**`)
    for (const example of doc.examples) {
      const trimmed = example.trim()
      blocks.push(/^\s*(`{3,}|~{3,})/m.test(trimmed) ? text(trimmed) : codeBlock(trimmed))
    }
  }
  if (doc.see?.length) {
    blocks.push(`**${LABELS.see}**`)
    blocks.push(doc.see.map(item => listItem(text(item))).join('\n'))
  }
  for (const tag of doc.tags ?? []) {
    const name = capitalize(tag.name)
    blocks.push(tag.text.trim() ? `**${name}:** ${text(tag.text)}` : `**${name}**`)
  }
  return blocks
}

export interface SignatureGroup {
  signatures: string[]
  doc?: ApiDoc
}

/**
 * Groups the signatures of an entry with their documentation.
 * - Without overloads, the signature lines form one group with the entry's documentation.
 * - With overloads, each documented overload starts a group, and the undocumented overloads
 *   following it share its documentation (a shared contract is documented on its first
 *   overload). Undocumented overloads before the first documented one form a group without
 *   documentation.
 * - When no overload is documented, all overloads form one group with the entry's
 *   documentation, which may be inherited from an overridden member.
 */
export function signatureGroups(entry: DocsEntry): SignatureGroup[] {
  const overloads = entry.overloads ?? []
  if (!overloads.some(overload => overload.doc)) {
    const signatures = overloads.length ? overloads.map(overload => overload.signature) : entry.signature.split('\n')
    return [{ signatures, doc: entry.doc }]
  }
  const groups: SignatureGroup[] = []
  for (const { signature, doc } of overloads) {
    if (doc || !groups.length) groups.push({ signatures: [signature], doc })
    else groups.at(-1)!.signatures.push(signature)
  }
  return groups
}

/**
 * Renders an entry: the heading, then for each signature group its signatures in one code
 * block followed by its documentation.
 */
export function renderEntry(entry: DocsEntry, level: number) {
  const blocks = [renderHeading(entry, level)]
  for (const group of signatureGroups(entry)) {
    blocks.push(codeBlock(group.signatures.join('\n')))
    if (group.doc) blocks.push(...renderDoc(group.doc, level))
  }
  return blocks.join('\n\n')
}
