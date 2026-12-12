/**
 * Returns the anchor of an API entry: the `id` of its heading and the fragment of links to it.
 * The anchor is a function of the entry id alone, so it is stable across builds and pages.
 *
 * Rule, for an id `<module>:<path>` split at the first `:`:
 * - module: the leading `@` is removed and each `/` becomes `-`
 *   (`cordis` → `cordis`, `@cordisjs/http` → `cordisjs-http`);
 * - path: a `#` separator (instance member) becomes `-` and a `.` separator (static member)
 *   is kept; within member names, the characters `A-Z a-z 0-9 _ $ -` are kept and every run
 *   of other characters (including `.` inside quotes and brackets) becomes `_`, except that
 *   such a run is dropped at the start or end of a name that has other characters
 *   (`Events#"cli/error"` → `events-cli_error`, `FsError.[Symbol.hasInstance]` →
 *   `fserror.symbol_hasinstance`, `Http#()` → `http-_`);
 * - the anchor is `<module>-<path>` in lowercase, such as `cordis-context-use` and
 *   `cordis-service.init`.
 *
 * Anchors therefore contain only URL-safe characters (`a-z 0-9 _ $ - .`). Distinct ids may map
 * to the same anchor in principle, such as ids differing only in case;
 * {@link findAnchorConflicts} reports such ids.
 */
export function entryAnchor(id: string): string {
  const colon = id.indexOf(':')
  const module = id.slice(0, colon).replace(/^@/, '').replaceAll('/', '-')
  const path = id.slice(colon + 1)
  return `${module}-${encodePath(path)}`.toLowerCase()
}

const SPECIAL = /[\s~`!@#$%^&*()\-_+=[\]{}|\\;:"'“”‘’<>,.?/]+/g

/**
 * The slugify function of the site, which VitePress applies to the text of headings without an
 * explicit id and to the fragments of internal links:
 * - a lowercase text of the characters of anchors (`a-z 0-9 _ $ - .`) starting with a letter,
 *   such as an anchor of an API entry, is kept, so that links to these anchors resolve;
 * - other text is slugified as by VitePress: combining marks and control characters are
 *   removed, runs of whitespace and punctuation become `-`, a leading digit is prefixed with
 *   `_`, and the result is lowercased.
 */
export function slugify(text: string): string {
  if (/^[a-z][a-z0-9_$.-]*$/.test(text)) return text
  return text.normalize('NFKD')
    .replace(/[\u0300-\u036F]/g, '')
    .replace(/[\u0000-\u001F]/g, '')
    .replace(SPECIAL, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^(\d)/, '_$1')
    .toLowerCase()
}

/** Splits a path at `#` and `.` separators outside quotes and brackets. */
export function splitPath(path: string) {
  const parts: { sep: string; name: string }[] = []
  let sep = '', name = '', quote = '', depth = 0
  for (const ch of path) {
    if (quote) {
      if (ch === quote) quote = ''
    } else if (ch === '"' || ch === '\'') {
      quote = ch
    } else if (ch === '[' || ch === '(') {
      depth++
    } else if ((ch === ']' || ch === ')') && depth) {
      depth--
    } else if ((ch === '#' || ch === '.') && !depth) {
      parts.push({ sep, name })
      sep = ch, name = ''
      continue
    }
    name += ch
  }
  parts.push({ sep, name })
  return parts
}

function encodePath(path: string) {
  return splitPath(path).map(({ sep, name }) => {
    let encoded = name.replace(/[^\w$-]+/g, '_')
    const trimmed = encoded.replace(/^_+|_+$/g, '')
    // Runs at the edges come from quotes and brackets, which carry no information.
    if (trimmed && /[^\w$-]/.test(name)) encoded = trimmed
    return (sep === '#' ? '-' : sep) + encoded
  }).join('')
}

/**
 * Returns an error message for each group of entry ids sharing an anchor.
 *
 * @param anchors - the anchors of the headings of an entry, which are by default the anchor of
 *   its id; an entry with a heading for each signature group has several
 */
export function findAnchorConflicts(ids: Iterable<string>, anchors: (id: string) => string[] = id => [entryAnchor(id)]) {
  const groups = new Map<string, string[]>()
  for (const id of ids) {
    for (const anchor of anchors(id)) groups.set(anchor, [...groups.get(anchor) ?? [], id])
  }
  return [...groups]
    .filter(([, list]) => list.length > 1)
    .map(([anchor, list]) => `API entries ${list.map(id => `"${id}"`).join(', ')} share the anchor "${anchor}"`)
}
