<script setup lang="ts">
import { computed } from 'vue'
import { withBase } from 'vitepress'
import type { Crumb } from '../../src/plugins/page-graph/crumbs.ts'
import { breadcrumbsOf } from '../composables/page-tree.ts'

const props = withDefaults(defineProps<{
  url: string
  /** Root element, such as `nav` for the breadcrumb of the current page. */
  is?: string
  /** The URL is the current page, whose crumb is marked with `aria-current`. */
  current?: boolean
  /** Title shown for a page outside the page tree, which has no breadcrumbs. */
  title?: string
  /** The page does not exist. */
  dead?: boolean
}>(), { is: 'span' })

const crumbs = computed((): (Crumb & { dead?: boolean })[] => {
  const crumbs = breadcrumbsOf(props.url)
  if (crumbs.length || props.title === undefined) return crumbs
  return [props.dead ? { title: props.title, dead: true } : { title: props.title, link: props.url }]
})
</script>

<template>
  <component :is="props.is" class="breadcrumb" :aria-label="props.is === 'nav' ? 'Breadcrumb' : undefined">
    <template v-for="(crumb, index) in crumbs" :key="index">
      <span v-if="index" class="bc-sep" aria-hidden="true">&gt;</span>
      <a
        v-if="crumb.link"
        :href="withBase(crumb.link)"
        :aria-current="current && index === crumbs.length - 1 ? 'page' : undefined"
      >{{ crumb.title }}</a>
      <span v-else class="bc-plain" :class="{ dead: crumb.dead }">{{ crumb.title }}</span>
    </template>
  </component>
</template>

<style scoped>
.breadcrumb {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
}

.breadcrumb a {
  font-weight: 500;
  color: var(--vp-c-brand-1);
  text-decoration: none;
  line-height: 1.6;
  transition: color 0.25s;
}

.breadcrumb a:hover {
  text-decoration: underline;
}

.bc-plain {
  font-weight: 500;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}

.bc-plain.dead {
  color: var(--vp-c-danger-1);
}

.bc-sep {
  margin: 0 6px;
  line-height: 1.6;
  color: var(--vp-c-text-3);
}
</style>
