// Bundles docs-cli into dist/docs-cli.mjs of this directory, which the actions run without
// installing dependencies. TypeScript is not bundled: the Twoslash checks load the TypeScript
// of the checked workspace.
import { build } from 'esbuild'

const dir = import.meta.dirname

await build({
  entryPoints: [`${dir}/../cli/src/bin.ts`],
  outfile: `${dir}/dist/docs-cli.mjs`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['typescript'],
  // Bundled CommonJS dependencies call `require`, which an ES module does not define.
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  logLevel: 'info',
})
