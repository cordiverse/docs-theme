import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { cloneSources, linkSources, sourceStatus } from './link.ts'

const USAGE = `Usage: docs-cli <command> [options]

Commands for a documentation site (the directory containing site.yaml):
  sources link [<source>=<repository directory> ...] [--root <site>] [--search <dir>]
      Point .sources/<id> at the content directories of local checkouts.
  sources clone [--root <site>]
      Clone the configured branch of each source into .sources/.clones/ and link it.
  sources status [--root <site>]
      Show where .sources/<id> points.
`

/** Runs the command line interface and resolves to the exit code. */
export async function main(argv: readonly string[]): Promise<number> {
  const { values: options, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      root: { type: 'string' },
      search: { type: 'string' },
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
      default:
        process.stderr.write(USAGE)
        return command === undefined || command === 'help' || options.help ? 0 : 1
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    return 1
  }
}
