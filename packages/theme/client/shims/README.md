# Shims

Type declarations for untyped modules imported by the theme:

- `app-data.d.ts`, `theme-default.d.ts`: internal JavaScript modules of VitePress, declared as ambient modules.
- `el-scrollbar.d.ts`, `vp-*.d.ts`: the `el-scrollbar` package, whose `main` is TypeScript source, and internal `.vue` components of the default theme. `skipLibCheck` does not apply to them, so `tsconfig.json` maps them to these files through `paths`, which keeps their implementations out of the program.
