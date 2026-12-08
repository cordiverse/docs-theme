import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node, type YAMLMap } from 'yaml'

/** A parsed YAML file whose nodes report their source lines. */
export class YamlFile {
  readonly root: Node | null
  readonly errors: string[] = []
  private lines = new LineCounter()

  /**
   * @param display - path of the file in messages
   */
  constructor(readonly display: string, text: string) {
    const doc = parseDocument(text, { lineCounter: this.lines, prettyErrors: false })
    for (const error of doc.errors) this.errors.push(`${display}:${this.lines.linePos(error.pos[0]).line}: ${error.message}`)
    this.root = doc.errors.length ? null : doc.contents as Node | null
  }

  /** 1-based line of a node. */
  line(node: Node | null | undefined) {
    return node?.range ? this.lines.linePos(node.range[0]).line : 1
  }

  /** Records an error at a node and returns `undefined`. */
  error(node: Node | null | undefined, message: string): undefined {
    this.errors.push(`${this.display}:${this.line(node)}: ${message}`)
    return undefined
  }

  /** Returns the string value of a scalar node, or records an error. */
  string(node: Node | null | undefined, what: string): string | undefined {
    if (isScalar(node) && typeof node.value === 'string' && node.value) return node.value
    return this.error(node, `${what} must be a non-empty string`)
  }

  /**
   * Returns the pairs of a map node by key. Keys outside `allowed` are omitted and reported
   * in one error; callers may compare {@link errors} to skip the node.
   */
  map(node: Node | null | undefined, what: string, allowed?: string[]): Map<string, { key: Node; value: Node | null }> | undefined {
    if (!isMap(node)) return this.error(node, `${what} must be a mapping`)
    const result = new Map<string, { key: Node; value: Node | null }>()
    const unknown: Node[] = []
    for (const pair of (node as YAMLMap<Node, Node | null>).items) {
      const key = pair.key
      if (!isScalar(key) || typeof key.value !== 'string') {
        this.error(key, `keys of ${what} must be strings`)
        continue
      }
      if (allowed && !allowed.includes(key.value)) unknown.push(key)
      else result.set(key.value, { key, value: pair.value ?? null })
    }
    if (unknown.length) {
      const names = unknown.map(key => `"${(key as { value: string }).value}"`).join(', ')
      this.error(unknown[0], `unknown ${unknown.length > 1 ? 'keys' : 'key'} ${names} in ${what}`)
    }
    return result
  }

  /** Returns the items of a sequence node, or records an error. */
  seq(node: Node | null | undefined, what: string): (Node | null)[] | undefined {
    if (isSeq(node)) return node.items as (Node | null)[]
    return this.error(node, `${what} must be a list`)
  }
}
