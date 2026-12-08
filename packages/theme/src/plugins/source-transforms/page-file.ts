import { posix, relative, sep } from 'node:path'

/** Returns the path of the page being rendered, relative to `srcDir`. */
export function pageFile(env: any, srcDir: string): string | undefined {
  // VitePress sets `path` and `realPath`; the local search index sets only `path`.
  const file: unknown = env?.realPath ?? env?.path
  if (typeof file !== 'string') return
  const path = relative(srcDir, file).split(sep).join('/')
  if (!path || path.startsWith('../') || path === '..' || posix.isAbsolute(path)) return
  return path
}
