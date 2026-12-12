import { spawn } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { dirname, posix, relative, resolve, sep } from 'node:path'
import type { Plugin } from 'vitepress'
import type { Source } from '@cordisjs/docs-cli'
import { OPEN_IN_VSCODE_ENDPOINT } from './endpoint.ts'

/**
 * Whether the process that starts the dev server runs in an integrated terminal of VSCode.
 * VSCode sets `TERM_PROGRAM` in every integrated terminal and points `VSCODE_IPC_HOOK_CLI` at
 * the CLI socket of that window.
 */
function inVSCodeTerminal() {
  return process.env.TERM_PROGRAM === 'vscode'
}

/**
 * Returns the `code` executable. An integrated terminal adds the CLI of the application to
 * `PATH`; when it has been overwritten, the path is derived from `VSCODE_GIT_ASKPASS_NODE`,
 * which the Git extension points inside the application bundle.
 */
function resolveCodeBin() {
  const askpass = process.env.VSCODE_GIT_ASKPASS_NODE
  if (askpass) {
    // <application>/Contents/Frameworks/... → <application>/Contents/Resources/app/bin/code
    const index = askpass.indexOf('/Contents/Frameworks/')
    if (index > 0) {
      const bin = resolve(askpass.slice(0, index), 'Contents/Resources/app/bin/code')
      if (existsSync(bin)) return bin
    }
  }
  return 'code'
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => (body += chunk))
    req.on('end', () => resolve(body))
    req.on('error', reject)
  })
}

/**
 * Resolves the path of a page relative to `srcDir` to the real path of its source file, so that
 * a page mounted from a linked checkout opens at its location in that checkout. Returns
 * `undefined` for a file that is not a page, lies outside `srcDir` or does not exist.
 */
export function resolvePageFile(srcDir: string, file: string): string | undefined {
  if (!file.endsWith('.md')) return
  const path = relative(srcDir, resolve(srcDir, file)).split(sep).join('/')
  if (!path || path === '..' || path.startsWith('../') || posix.isAbsolute(path)) return
  const source = resolve(srcDir, path)
  if (!existsSync(source)) return
  try {
    return realpathSync(source)
  } catch {
    // A symbolic link loop or an unreadable link target.
    return
  }
}

/** A GitHub URL of a file at a commit, with an optional line: `https://github.com/<repo>/blob/<commit>/<path>#L<line>`. */
const GITHUB_BLOB = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/blob\/[^/]+\/([^#?]+)(?:#L(\d+))?/

/**
 * Resolves the GitHub URL of a line of a source file to its location in the local checkout of
 * a source of the same repository: the real path of the file followed by `:<line>`, the form of
 * `code --goto`. The root of a checkout is the content directory of its source (`dir`) without
 * the path of the content directory in the repository (`path`). Returns `undefined` for another
 * URL, a repository without a checkout, or a file outside the checkout or absent from it.
 */
export function resolveSourceFile(sources: Pick<Source, 'repo' | 'path' | 'dir'>[], url: string): string | undefined {
  const match = url.match(GITHUB_BLOB)
  if (!match) return
  const [, repo, encoded, line] = match
  let path: string
  try {
    path = decodeURIComponent(encoded)
  } catch {
    return
  }
  for (const source of sources) {
    if (source.repo !== repo || !existsSync(source.dir)) continue
    const up = source.path.split('/').filter(segment => segment && segment !== '.').map(() => '..')
    const root = resolve(realpathSync(source.dir), ...up)
    const file = resolve(root, path)
    const inside = relative(root, file)
    if (!inside || inside.startsWith('..') || posix.isAbsolute(inside.split(sep).join('/')) || !existsSync(file)) continue
    return line ? `${realpathSync(file)}:${line}` : realpathSync(file)
  }
}

/**
 * Adds an endpoint that opens the source file of a page, or the local file of a GitHub source
 * link (see {@link resolveSourceFile}), in the VSCode window that runs the dev server, and
 * defines `__VSCODE_TERMINAL__` for the client, whose Edit link and API source links call it.
 *
 * The endpoint exists only in development, and only when the dev server runs in an integrated
 * terminal of VSCode: `code` then receives the environment of that terminal, whose
 * `VSCODE_IPC_HOOK_CLI` selects the window. Production builds define `__VSCODE_TERMINAL__` as
 * `false`.
 */
export function openInVSCode(srcDir: string, sources: Source[] = []): Plugin {
  return {
    name: 'cordis:open-in-vscode',
    config(_config, { command }) {
      return {
        define: {
          __VSCODE_TERMINAL__: JSON.stringify(command === 'serve' && inVSCodeTerminal()),
        },
      }
    },
    configureServer(server) {
      if (!inVSCodeTerminal()) return
      server.middlewares.use(async (req, res, next) => {
        if (req.method !== 'POST' || req.url?.split('?')[0] !== OPEN_IN_VSCODE_ENDPOINT) {
          return next()
        }

        const fail = (code: number, message: string) => {
          res.statusCode = code
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ message }))
        }

        let body: { file?: unknown; url?: unknown }
        try {
          body = JSON.parse(await readBody(req))
        } catch {
          return fail(400, 'invalid JSON body')
        }
        let source: string | undefined
        if (typeof body.url === 'string') {
          source = resolveSourceFile(sources, body.url)
          if (!source) return fail(404, `no local file for ${body.url}`)
        } else if (typeof body.file === 'string') {
          source = resolvePageFile(srcDir, body.file)
          if (!source) return fail(404, `no such page: ${body.file}`)
        } else {
          return fail(400, 'file or url is required')
        }

        // The environment is inherited, so `code` opens the file in the window of this terminal.
        const child = spawn(resolveCodeBin(), ['--goto', source], {
          stdio: 'ignore',
          detached: true,
          cwd: dirname(source),
        })
        child.on('error', (error) => fail(500, `failed to launch code: ${error.message}`))
        child.on('spawn', () => {
          child.unref()
          res.statusCode = 204
          res.end()
        })
      })
    },
  }
}
