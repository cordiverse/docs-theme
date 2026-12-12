<script setup lang="ts">
import { computed } from 'vue'
import { useData } from 'vitepress'
import { openInVSCode } from '../composables/open-in-vscode.ts'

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

function openPage() {
  openInVSCode({ file: page.value.filePath })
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
      @click.prevent="openPage"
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
