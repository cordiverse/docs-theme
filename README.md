# Cordis Docs Theme

Tooling of the Cordis documentation site [cordis.io](https://cordis.io). The site assembles the documentation of several source repositories, each of which keeps its pages next to its code.

| Package | Description |
| --- | --- |
| [`@cordisjs/docs-cli`](packages/cli) | Configuration formats, source management and the checks of source repositories, including Twoslash generation. Node.js only. |
| [`@cordisjs/docs-theme`](packages/theme) | The VitePress integration (`defineSite`) and the client theme (`@cordisjs/docs-theme/client`). |

## Site Configuration

A documentation site contains `site.yaml`, the pages of the site itself under `docs/`, and `.vitepress/` with two files:

```ts
// .vitepress/config.ts
import { fileURLToPath } from 'node:url'
import { defineSite } from '@cordisjs/docs-theme'

export default defineSite(fileURLToPath(new URL('..', import.meta.url)))
```

```ts
// .vitepress/theme/index.ts
export { default } from '@cordisjs/docs-theme/client'
```

`site.yaml` declares the sources, the top navigation and the sidebars:

```yaml
sources:
  cordis:                         # source id, used in fragment references and doc: links
    repo: cordiverse/cordis
    branch: docs-release          # checked out by `docs-cli sources clone` (default: main)
    path: docs                    # content directory, containing docs.yaml
    mounts:                       # URL paths of the fragments; unmounted fragments are not built,
                                  # and a fragment that the source has not published is skipped
      guide: /guide/cordis/
      reference: /reference/cordis/

nav:                              # VitePress navigation items, passed as-is
  - text: Guide
    items:
      - { text: Cordis, link: /guide/cordis/ }

sidebar:
  /guide/cordis/: cordis:guide    # one fragment as the whole sidebar
  /reference/:                    # site pages, groups and top-level includes
    - index.md
    - { include: cordis:reference }
```

Each source declares its sidebar fragments in `<content dir>/docs.yaml`, one for each directory directly under the content directory:

```yaml
sidebar:
  guide:
    - index.md                    # paths are relative to guide/
    - text: Getting Started       # non-clickable group
      items:
        - getting-started/quick-start.md
    - link: core/index.md         # group linking to a page
      items:
        - core/context.md
```

Every page of a fragment is listed exactly once. Page titles are the frontmatter `sidebarTitle` or the first h1. Pages link to other sources with `doc:<source>/<path>` and to API entries with `api:<entry id>`.

`<Breadcrumb href="<link>" />` shows the breadcrumbs of a page, whose link takes the same forms as other links. A fragment adds the heading it refers to as the last crumb, such as `Cordis > Advanced > Fiber > Tasks` for `<Breadcrumb href="./fiber.md#tasks" />`. The Markdown output of a page writes the crumbs as links.

A `see` container lists references, either as one paragraph, shown on the line of its label, or as an unordered list, shown below it. A reference that consists of one link to a page is shown as the breadcrumbs of the page; other references, such as links to API entries, are kept. The `@see` references of the API documentation are rendered in the same container.

```md
::: see
- [Fiber](./fiber.md#tasks)
- [`Context.inject`](api:cordis:Context#inject)
:::
```

The site reads each source from `.sources/<id>`, and links every mount into `docs/` as a generated symbolic link, which must be listed in `.gitignore`. `docs-cli sources link` points `.sources/<id>` at local checkouts, `docs-cli sources clone` clones the configured branches (in CI), and `docs-cli sources status` shows the links. `docs-cli sources link <source>=<dir>` selects the checkout of one source explicitly, and `docs-cli sources link <owner>/<name>=<dir>` that of every source of a repository.

## Source Repositories

A source repository checks its documentation with two commands of `docs-cli`, both taking the content directory as `--path` (default: the repository root):

- `docs-cli check` validates `docs.yaml`: every fragment lists each of its pages exactly once.
- `docs-cli twoslash` compiles the `twoslash` code blocks of the content directory and of the JSDoc examples in `<content dir>/.release/api-catalog.json`, and writes `<content dir>/.release/twoslash.json`. With `--all`, it checks every `ts` block regardless of the flag and writes nothing.

With `--watch`, `docs-cli twoslash` recompiles the blocks when the repository changes: a change of a Markdown file or of the API catalog compiles the blocks of new code, and a change of a TypeScript file, a `tsconfig*.json` or a `package.json` recompiles every block. Each update writes the results of the passing blocks together with the diagnostics of the failing ones. The dev server of a site runs `docs-cli twoslash --watch` in the repository of each source, so that pages show the Twoslash results of the local checkout.

The actions `cordiverse/docs-theme/check` and `cordiverse/docs-theme/twoslash` run these commands in GitHub Actions, after the API catalog is generated by `cordiverse/api-catalog/build`. They only write files locally; publishing the content directory to the site is a separate step of the source repository's workflow:

```yaml
- uses: actions/checkout@v6
- run: yarn
- uses: cordiverse/api-catalog/build@v0
  with:
    out: docs/.release/api-catalog.json
- uses: cordiverse/docs-theme/check@canary
  with:
    path: docs
- uses: cordiverse/docs-theme/twoslash@canary
  with:
    path: docs
```

The actions are defined in `packages/actions` and run a bundle of `@cordisjs/docs-cli`. Both the action directories and the bundle exist only in the commits of the tags: `@canary` follows the latest commit of `main`, and `@v0` (with `@v<version>`) follows the published releases. The Twoslash checks use the TypeScript installed in the checked repository.

## Development

```sh
yarn
yarn build
yarn typecheck
yarn test
```

## License

[MIT](LICENSE)
