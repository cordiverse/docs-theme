<script setup lang="ts">
import { computed } from 'vue'
import { useData } from 'vitepress'
import Breadcrumb from './breadcrumb.vue'

const { page } = useData()

const sections = computed(() => [
  { title: 'Links on this page', refs: page.value.outlinks ?? [] },
  { title: 'Linked from', refs: page.value.backlinks ?? [] },
].filter(section => section.refs.length))
</script>

<template>
  <!-- The frame is shared with custom blocks, see styles/doc.scss. -->
  <aside v-if="sections.length" class="related-links">
    <section v-for="section in sections" :key="section.title" class="lb-section">
      <h2 class="lb-title">{{ section.title }}</h2>
      <ul>
        <li v-for="ref in section.refs" :key="ref.url">
          <Breadcrumb :url="ref.url" :title="ref.title" :dead="ref.dead" />
        </li>
      </ul>
    </section>
  </aside>
</template>

<style scoped>
.related-links {
  margin-top: 48px;
}

.lb-section {
  margin-bottom: 16px;
}

.lb-section:last-child {
  margin-bottom: 0;
}

.lb-title {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: 600;
  line-height: inherit;
  color: var(--vp-c-text-2);
}

ul {
  margin: 0;
  padding-left: 1.25em;
  list-style: disc;
}

li {
  margin: 2px 0;
  font-size: 14px;
}
</style>
