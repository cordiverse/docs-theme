import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { patches } from '../../src/plugins/theme-override/index.ts'

// The patched modules of the installed VitePress version.
const client = join(dirname(createRequire(import.meta.url).resolve('vitepress/package.json')), 'dist/client')

test('the patches apply to the installed default theme', () => {
  const outline = patches.find(patch => patch.file.endsWith('VPDocAsideOutline.vue'))!
  const component = outline.apply(readFileSync(join(client, 'theme-default/components/VPDocAsideOutline.vue'), 'utf8'), 'VPDocAsideOutline.vue')
  assert.match(component, /import \{ useActiveItemScroll \} from ".*active-item-scroll\.ts"/)
  assert.match(component, /useActiveItemScroll\(\(\) => container\.value\?\.closest\('\.aside-container'\)/)

  const composable = patches.find(patch => patch.file.endsWith('outline.js'))!
  const code = composable.apply(readFileSync(join(client, 'theme-default/composables/outline.js'), 'utf8'), 'outline.js')
  assert.doesNotMatch(code, /activeLink\.scrollIntoView/)
})

test('a missing insertion point is an error', () => {
  for (const patch of patches) assert.throws(() => patch.apply('', patch.file), /missing/)
})

test('the replaced components are imported by the installed default theme', () => {
  assert.match(readFileSync(join(client, 'theme-default/Layout.vue'), 'utf8'), /from ['"]\.\/components\/VPSidebar\.vue['"]/)
  assert.match(readFileSync(join(client, 'theme-default/components/VPNavBar.vue'), 'utf8'), /from ['"]\.\/VPNavBarSearch\.vue['"]/)
})
