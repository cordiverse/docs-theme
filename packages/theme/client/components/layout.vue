<script setup lang="ts">
import { computed } from 'vue'
import { useData, withBase } from 'vitepress'
import DefaultTheme from 'vitepress/theme'
import { fileToUrl } from '../../src/plugins/page-graph/url.ts'
import { breadcrumbsOf } from '../composables/page-tree.ts'
import Breadcrumb from './breadcrumb.vue'
import NotFound from './not-found.vue'
import RelatedLinks from './related-links.vue'
import Toolbar from './toolbar.vue'

const { Layout } = DefaultTheme
const { page } = useData()

const url = computed(() => fileToUrl(page.value.relativePath))
// Pages outside the sidebars, such as the home page, have no breadcrumbs.
const hasCrumbs = computed(() => breadcrumbsOf(url.value).length > 0)
// The Markdown output of a page is emitted at its path.
const markdownUrl = computed(() => withBase('/' + page.value.relativePath))
</script>

<template>
  <Layout>
    <template #doc-before>
      <div hidden aria-hidden="true" data-nosnippet>
        For LLMs: the Markdown version of this page is available at {{ markdownUrl }}.
      </div>
      <div class="doc-crumbs">
        <Breadcrumb v-if="hasCrumbs" :url="url" is="nav" current />
        <Toolbar />
      </div>
    </template>
    <template #doc-after>
      <RelatedLinks />
    </template>
    <template #not-found>
      <NotFound />
    </template>
  </Layout>
</template>

<style scoped>
.doc-crumbs {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 4px;
}

.doc-crumbs .breadcrumb {
  font-size: 13px;
}
</style>
