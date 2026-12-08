import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, readdirSync, readlinkSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { SOURCES_DIR, SRC_DIR } from './sources.ts'
import type { Mount } from './mounts.ts'

function lstat(path: string) {
  try {
    return lstatSync(path)
  } catch {}
}

function isInside(dir: string, path: string) {
  const rel = relative(dir, path)
  return !!rel && rel !== '..' && !rel.startsWith('..' + sep)
}

/** A symbolic link that points into `.sources/`, as created by {@link syncMounts}. */
function isGenerated(root: string, path: string) {
  if (!lstat(path)?.isSymbolicLink()) return false
  return isInside(resolve(root, SOURCES_DIR), resolve(dirname(path), readlinkSync(path)))
}

/** Lists the symbolic links under a directory without following them. */
function listLinks(dir: string): string[] {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap(entry => {
    const path = join(dir, entry.name)
    if (entry.isSymbolicLink()) return [path]
    if (entry.isDirectory()) return listLinks(path)
    return []
  })
}

/**
 * Creates a relative symbolic link `docs/<mount>` → `.sources/<id>/<fragment>` for each mount,
 * and removes generated links that are no longer declared, together with directories left empty.
 * Idempotent. A mount point occupied by anything other than a generated link is an error.
 */
export function syncMounts(root: string, mounts: Mount[]) {
  const srcDir = resolve(root, SRC_DIR)
  const errors: string[] = []
  const desired = new Map(mounts.map(mount => {
    const path = join(srcDir, mount.dir)
    return [path, relative(dirname(path), resolve(root, SOURCES_DIR, mount.source.id, mount.fragment))]
  }))

  for (const path of listLinks(srcDir)) {
    if (desired.has(path) || !isGenerated(root, path)) continue
    unlinkSync(path)
    // Remove directories that only held the link.
    for (let dir = dirname(path); isInside(srcDir, dir); dir = dirname(dir)) {
      try {
        rmdirSync(dir)
      } catch {
        break
      }
    }
  }

  for (const [path, target] of desired) {
    const stat = lstat(path)
    if (stat) {
      if (stat.isSymbolicLink() && readlinkSync(path) === target) continue
      if (!isGenerated(root, path)) {
        errors.push(`${relative(root, path)}: the mount point is occupied by a file, directory or link not created by the site`)
        continue
      }
      unlinkSync(path)
    }
    try {
      mkdirSync(dirname(path), { recursive: true })
      symlinkSync(target, path, 'dir')
    } catch (error) {
      errors.push(`${relative(root, path)}: cannot create the mount point: ${error instanceof Error ? error.message : error}`)
    }
  }
  return errors
}

/**
 * Returns a warning for each mount point that Git does not ignore. Each mount point needs an
 * explicit entry in `.gitignore`. Outside a Git repository nothing is reported.
 */
export function checkIgnored(root: string, mounts: Mount[]) {
  return mounts.flatMap(mount => {
    const path = `${SRC_DIR}/${mount.dir}`
    try {
      execFileSync('git', ['check-ignore', '-q', '--no-index', path], { cwd: root, stdio: 'ignore' })
      return []
    } catch (error: any) {
      return error?.status === 1 ? [`${path}: the mount point is not ignored by Git; add "/${path}" to .gitignore`] : []
    }
  })
}
