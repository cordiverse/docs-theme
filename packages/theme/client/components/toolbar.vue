<script setup lang="ts">
import { computed } from 'vue'
import { useData } from 'vitepress'

const { page } = useData()

/** Links to the page source on GitHub, at the default branch. */
const links = computed(() => {
  const source = page.value.source
  if (!source) return []
  const url = (view: string) => `https://github.com/${source.repo}/${view}/HEAD/${source.path}`
  return [
    { text: 'Source', href: url('blob') },
    { text: 'History', href: url('commits') },
    { text: 'Edit', href: url('edit') },
  ]
})
</script>

<template>
  <div v-if="links.length" class="toolbar">
    <span v-for="link in links" :key="link.text" class="toolbar-item">[<a
      class="toolbar-link"
      :href="link.href"
      target="_blank"
      rel="noreferrer"
    >{{ link.text }}</a>]</span>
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
