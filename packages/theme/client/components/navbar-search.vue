<script setup lang="ts">
import { computed } from 'vue'
import { useData } from 'vitepress'
import { VPNavBarSearch, useLayout } from 'vitepress/theme'
import VPFlyout from 'vitepress/dist/client/theme-default/components/VPFlyout.vue'
import VPDocOutlineItem from 'vitepress/dist/client/theme-default/components/VPDocOutlineItem.vue'

const { theme, page } = useData()
const { headers, hasLocalNav, isHome } = useLayout()
const title = computed(() => {
  const outline = theme.value.outline
  return typeof outline === 'object' && !Array.isArray(outline)
    ? outline.label ?? 'On this page'
    : 'On this page'
})
</script>

<template>
  <div class="nav-search">
    <VPNavBarSearch />
    <VPFlyout
      v-if="hasLocalNav && !isHome"
      :key="page.relativePath"
      class="VPNavBarMenuGroup nav-outline"
      :button="title"
      :label="title"
    >
      <VPDocOutlineItem :headers="headers" :root="true" />
    </VPFlyout>
  </div>
</template>

<style scoped>
.nav-search {
  display: flex;
  align-items: center;
}

@media (min-width: 768px) {
  .nav-search {
    flex-grow: 1;
  }
}

.nav-search :deep(.VPNavBarSearch) {
  flex-grow: 0;
}

/* Between 960px and 1280px the aside is hidden, so the outline becomes a navbar menu. */
.nav-outline {
  display: none;
  margin-left: 8px;
}

@media (min-width: 960px) and (width < 1280px) {
  .nav-outline {
    display: block;
  }
}

.nav-outline :deep(.menu) {
  right: auto;
  left: 0;
  transform-origin: top left;
}

.nav-outline :deep(.VPMenu) {
  width: 320px;
  max-width: calc(100vw - 64px);
}

/* Indentation is inside the links, so hover backgrounds and click areas span the menu. */
.nav-outline :deep(.VPDocOutlineItem) {
  padding: 0;
  --outline-indent: var(--outline-parent-indent, 0px);
}

.nav-outline :deep(li) {
  --outline-parent-indent: calc(var(--outline-indent) + 16px);
}

.nav-outline :deep(.outline-link) {
  padding-left: var(--outline-parent-indent);
  color: var(--vp-c-text-1);
}
</style>
