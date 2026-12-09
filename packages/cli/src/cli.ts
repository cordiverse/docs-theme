import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { buildTwoslash, runCheck, watchTwoslash, type CheckResult } from './check.ts'
import { cloneSources, linkSources, sourceStatus } from './link.ts'

const USAGE = `Usage: docs-cli <command> [options]

Commands for a documentation site (the directory containing site.yaml):
  sources link [<source>=<repository directory> ...] [--root <site>] [--search <dir>]
      Point .sources/<id> at the content directories of local checkouts. A spec may name a
      repository instead of a source, as <owner>/<name>=<dir>, to link every source of it.
  sources clone [--root <site>]
      Clone the configured branch of each source into .sources/.clones/ and link it.
  sources status [--root <site>]
      Show where .sources/<id> points.

Commands for a source repository:
  check [--root <repo>] [--path <content dir>]
      Check docs.yaml of the content directory (default: the root).
  twoslash [--root <repo>] [--path <content dir>] [--all | --watch]
      Compile the twoslash code blocks of the content directory and of the JSDoc examples in
      <content dir>/.release/api-catalog.json, and write <content dir>/.release/twoslash.json.
      With --all, every ts block is checked regardless of the twoslash flag, and no file is written.
      With --watch, the blocks are recompiled on changes, and the results of the passing blocks
      are written together with the diagnostics of the failing ones.
`

/** Reports errors; within GitHub Actions, located errors become annotations. */
function report(result: CheckResult) {
  for (const error of result.errors) {
    const match = process.env.GITHUB_ACTIONS && error.match(/^([^:\s]+):(\d+)(?::(\d+))?(?: \([^)]*\))?: ([\s\S]*)$/)
    if (match) {
      const [, file, line, column, message] = match
      console.log(`::error file=${file},line=${line}${column ? `,col=${column}` : ''}::${message.replace(/\n/g, '%0A')}`)
    } else {
      console.error(error)
    }
  }
  if (result.summary) console.error(result.summary)
}

/** Runs the command line interface and resolves to the exit code. */
export async function main(argv: readonly string[]): Promise<number> {
  const { values: options, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      root: { type: 'string' },
      path: { type: 'string' },
      search: { type: 'string' },
      all: { type: 'boolean' },
      watch: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  const [command, ...rest] = positionals
  try {
    switch (options.help ? 'help' : command) {
      case 'sources': {
        const root = resolve(options.root ?? '.')
        const [action, ...specs] = rest
        if (action === 'link') await linkSources(root, specs, { search: options.search })
        else if (action === 'clone') cloneSources(root)
        else if (action === 'status') console.log(sourceStatus(root).join('\n'))
        else throw new Error(`unknown command "sources ${action ?? ''}"`)
        return 0
      }
      case 'check': {
        const result = runCheck({ root: options.root, path: options.path })
        report(result)
        return result.errors.length ? 1 : 0
      }
      case 'twoslash': {
        if (options.watch) {
          if (options.all) throw new Error('--watch cannot be combined with --all')
          const watcher = await watchTwoslash({ root: options.root, path: options.path })
          // Runs until interrupted, or until the parent process of a forked watcher disconnects.
          await new Promise<void>((resolve) => {
            for (const event of ['SIGINT', 'SIGTERM', 'disconnect'] as const) process.once(event, () => resolve())
          })
          await watcher.close()
          // An open IPC channel keeps both processes alive.
          if (process.connected) process.disconnect()
          return 0
        }
        const result = await buildTwoslash({ root: options.root, path: options.path, all: options.all })
        report(result)
        if (result.out) console.error(`Wrote ${result.out}`)
        return result.errors.length ? 1 : 0
      }
      default:
        process.stderr.write(USAGE)
        return command === undefined || command === 'help' || options.help ? 0 : 1
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    return 1
  }
}
