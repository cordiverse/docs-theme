<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, withBase } from 'vitepress'
import { suggestPages } from '../../src/plugins/page-graph/suggest.ts'
import { canonicalize } from '../../src/plugins/page-graph/url.ts'
import { pageTree } from '../composables/page-tree.ts'
import Breadcrumb from './breadcrumb.vue'

const route = useRoute()

// The static 404 page is rendered for /404; the requested URL is only known in the browser.
const attempted = ref('')
onMounted(() => {
  watch(() => route.path, path => {
    attempted.value = canonicalize(decodeURI(path))
  }, { immediate: true })
})

const suggestions = computed(() => attempted.value ? suggestPages(attempted.value, pageTree.value) : [])
</script>

<template>
  <div class="not-found vp-doc">
    <h1>Page not found</h1>
    <p v-if="attempted">The page <code>{{ attempted }}</code> does not exist.</p>
    <template v-if="suggestions.length">
      <p>Similar pages:</p>
      <ul>
        <li v-for="suggestion in suggestions" :key="suggestion.url">
          <Breadcrumb :url="suggestion.url" :title="suggestion.title" />
        </li>
      </ul>
    </template>
    <p>Search the site with <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>K</kbd>, or go <a :href="withBase('/')">back to the home page</a>.</p>
  </div>
</template>

<style scoped>
.not-found {
  width: 100%;
  max-width: 752px;
  margin: 0 auto;
  padding: 32px 24px 96px;
}

.not-found li {
  font-size: 14px;
}

@media (min-width: 768px) {
  .not-found {
    padding: 48px 32px 128px;
  }
}
</style>
