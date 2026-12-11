import { spawn } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { dirname, posix, relative, resolve, sep } from 'node:path'
import type { Plugin } from 'vitepress'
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

/**
 * Adds an endpoint that opens the source file of a page in the VSCode window that runs the dev
 * server, and defines `__VSCODE_TERMINAL__` for the client, whose Edit link calls it.
 *
 * The endpoint exists only in development, and only when the dev server runs in an integrated
 * terminal of VSCode: `code` then receives the environment of that terminal, whose
 * `VSCODE_IPC_HOOK_CLI` selects the window. Production builds define `__VSCODE_TERMINAL__` as
 * `false`.
 */
export function openInVSCode(srcDir: string): Plugin {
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

        let file: unknown
        try {
          file = JSON.parse(await readBody(req)).file
        } catch {
          return fail(400, 'invalid JSON body')
        }
        if (typeof file !== 'string') return fail(400, 'file is required')

        const source = resolvePageFile(srcDir, file)
        if (!source) return fail(404, `no such page: ${file}`)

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
