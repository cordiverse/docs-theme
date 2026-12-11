<script setup lang="ts">
import { computed } from 'vue'
import { useData, withBase } from 'vitepress'
import { OPEN_IN_VSCODE_ENDPOINT } from '../../src/plugins/open-in-vscode/endpoint.ts'

const { page } = useData()

/**
 * Whether the dev server runs in an integrated terminal of VSCode, in which the Edit link opens
 * the source file in that window. Defined by `src/plugins/open-in-vscode/index.ts`; always
 * `false` in production builds.
 */
const inVSCodeTerminal = __VSCODE_TERMINAL__

/** Links to the page source on GitHub, at the default branch. */
const links = computed(() => {
  const source = page.value.source
  if (!source) return []
  const url = (view: string) => `https://github.com/${source.repo}/${view}/HEAD/${source.path}`
  const links = [
    { text: 'Source', href: url('blob') },
    { text: 'History', href: url('commits') },
  ]
  // Locally, Edit opens the source file instead of the GitHub edit page.
  if (!inVSCodeTerminal) links.push({ text: 'Edit', href: url('edit') })
  return links
})

async function openInVSCode() {
  try {
    const response = await fetch(withBase(OPEN_IN_VSCODE_ENDPOINT), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: page.value.filePath }),
    })
    if (!response.ok) throw new Error(await response.text())
  } catch (error) {
    console.error('Failed to open the page in VSCode:', error)
  }
}
</script>

<template>
  <div v-if="links.length || inVSCodeTerminal" class="toolbar">
    <span v-for="link in links" :key="link.text" class="toolbar-item">[<a
      class="toolbar-link"
      :href="link.href"
      target="_blank"
      rel="noreferrer"
    >{{ link.text }}</a>]</span>
    <span v-if="inVSCodeTerminal" class="toolbar-item">[<a
      class="toolbar-link"
      href="#"
      @click.prevent="openInVSCode"
    >Edit</a>]</span>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-left: auto;
}

.toolbar-item {
  display: inline-flex;
  align-items: center;
  font-size: 13px;
  line-height: 1.6;
  color: var(--vp-c-text-3);
  white-space: nowrap;
}

.toolbar-link {
  flex-shrink: 0;
  color: var(--vp-c-brand-1);
  text-decoration: none;
  transition: color 0.25s;
}

.toolbar-link:hover {
  text-decoration: underline;
}
</style>
