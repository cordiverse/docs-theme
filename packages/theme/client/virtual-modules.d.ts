declare module 'virtual:cordis/page-tree' {
  const tree: import('../src/plugins/page-graph/types.ts').TreeNode[]
  export default tree
}

/**
 * Whether the dev server runs in an integrated terminal of VSCode, defined by
 * `src/plugins/open-in-vscode/index.ts`. Production builds always define `false`.
 */
declare const __VSCODE_TERMINAL__: boolean
