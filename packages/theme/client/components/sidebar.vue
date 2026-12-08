<script lang="ts" setup>
import { computed, nextTick, ref, watch, watchPostEffect } from 'vue'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { useData, useRoute, type DefaultTheme } from 'vitepress'
import ElScrollbar from 'el-scrollbar'
// Internal modules of the default theme; types in ../shims, resolution in src/plugins/theme-override.
import { useBodyScrollLock } from 'vitepress/dist/client/theme-default/composables/scroll-lock.js'
import { useLayout } from 'vitepress/dist/client/theme-default/composables/layout.js'
import { getSidebar } from 'vitepress/dist/client/theme-default/support/sidebar.js'
import VPSidebarGroup from 'vitepress/dist/client/theme-default/components/VPSidebarGroup.vue'
import iconSidebarExternal from '../icons/sidebar-external.svg?raw'
import iconSidebarSwitch from '../icons/sidebar-switch.svg?raw'
import { useActiveItemScroll } from '../composables/active-item-scroll.ts'
import { canonicalize } from '../../src/plugins/page-graph/url.ts'

const { hasSidebar, sidebarGroups } = useLayout()
const { page, theme } = useData<DefaultTheme.Config>()

// Items that leave the site or switch to another sidebar carry a hint icon. Only the rendered
// copy is marked; `theme.sidebar` stays unchanged for grouping and highlighting.
const sidebarGroupsWithHints = computed(() => {
  const config = theme.value.sidebar
  const current = JSON.stringify(getSidebar(config, page.value.relativePath))

  function withHints(items: DefaultTheme.SidebarItem[]): DefaultTheme.SidebarItem[] {
    return items.map((item) => {
      const link = item.link?.split(/[?#]/)[0]
      // External as in VitePress: with a protocol or starting with `//`.
      const external = link && /^(?:[a-z]+:|\/\/)/i.test(link)
      const switches = link?.startsWith('/') && !link.startsWith('//')
        && JSON.stringify(getSidebar(config, link)) !== current
      const hint = external
        ? { kind: 'external', label: 'External link', icon: iconSidebarExternal }
        : switches
          ? { kind: 'switch', label: 'Switches the sidebar', icon: iconSidebarSwitch }
          : undefined
      return {
        ...item,
        // The default theme renders `text` as HTML and uses it as a key.
        ...(hint && item.text ? {
          text: `<span class="sidebar-link-content"><span class="sidebar-link-label">${item.text}</span>`
            + `<span class="sidebar-link-hint sidebar-${hint.kind}" role="img" aria-label="${hint.label}" title="${hint.label}">${hint.icon}</span></span>`,
        } : {}),
        ...(item.items ? { items: withHints(item.items) } : {}),
      }
    })
  }

  return withHints(sidebarGroups.value)
})

const props = defineProps<{
  open: boolean
}>()

// ElScrollbar wraps the scrollable element, which receives the focus and the scroll lock.
const navEl = ref<{ wrapRef: HTMLElement } | null>(null)
const sidebarNavEl = ref<HTMLElement | null>(null)
const route = useRoute()
let pendingSidebarPath: string | undefined
let preserveSidebarScroll = false

// Navigation started from a sidebar link keeps the sidebar scroll position. The listener uses
// the capture phase as VitePress's link interception does; keyboard activation also clicks.
useEventListener('click', (event: MouseEvent) => {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  if (!(event.target instanceof Element) || event.target.closest('button')) return
  const link = event.target.closest<HTMLAnchorElement>('a[href]')
  if (!link || link.hasAttribute('target') || link.hasAttribute('download') || link.closest('.vp-raw')) return
  const target = new URL(link.href, link.baseURI)
  if (target.origin !== location.origin) return
  const path = canonicalize(target.pathname)
  pendingSidebarPath = sidebarNavEl.value?.contains(link) && path !== canonicalize(route.path) ? path : undefined
}, { capture: true })
useEventListener('popstate', () => { pendingSidebarPath = undefined })
watch(() => route.path, (path) => {
  preserveSidebarScroll = pendingSidebarPath === canonicalize(path)
  pendingSidebarPath = undefined
}, { flush: 'sync' })
useActiveItemScroll(() => navEl.value?.wrapRef, '.VPSidebarItem.is-active > .item > .link',
  () => !preserveSidebarScroll && !pendingSidebarPath)

const marker = ref<{ id: number; x: number; y: number; move: boolean } | null>(null)
// The scroll lock of the default theme, reference-counted with the mobile navigation screen.
const isLocked = useBodyScrollLock()

// The item indicators are only measured; a single shared marker moves between pages.
let markerGroup: Element | null = null
let markerId = 0
function resetMarker() {
  markerGroup = null
  marker.value = null
}

function updateMarker(animate = false) {
  const nav = sidebarNavEl.value
  if (!nav) {
    resetMarker()
    return
  }

  // As in the default theme, only items from level 2 with a left border show the indicator.
  const target = nav.querySelector<HTMLElement>(
    '.VPSidebarItem.is-active:not(.level-0):not(.level-1) > .item > .indicator',
  )
  const group = target?.closest('.items') ?? null
  if (!target || !target.getClientRects().length) {
    resetMarker()
    return
  }

  const origin = nav.getBoundingClientRect()
  const position = target.getBoundingClientRect()
  const sameGroup = group === markerGroup && marker.value !== null
  marker.value = {
    // Within a group the marker moves; across groups it fades out and in at the new position.
    id: sameGroup ? marker.value!.id : ++markerId,
    x: position.left - origin.left,
    y: position.top - origin.top,
    move: animate && sameGroup,
  }
  markerGroup = group
}

watch(
  [page, sidebarGroupsWithHints, sidebarNavEl, () => props.open],
  async () => {
    // Measure after the default theme has updated `is-active` and rebuilt the DOM.
    await nextTick()
    updateMarker(true)
  },
  { flush: 'post' },
)
// Layout changes move the marker; scrolling does not, as the marker shares the scroll container.
useResizeObserver(sidebarNavEl, () => updateMarker())

// a11y: focus the navigation when the sidebar opens
watchPostEffect(async () => {
  if (props.open) {
    isLocked.value = true
    await nextTick()
    navEl.value?.wrapRef.focus()
  } else {
    isLocked.value = false
  }
})

// Rebuild the groups when the sidebar is replaced, as the default theme does.
const key = ref(0)
watch(sidebarGroups, () => {
  resetMarker()
  key.value++
}, { deep: true })
</script>

<template>
  <ElScrollbar
    v-if="hasSidebar"
    ref="navEl"
    tag="aside"
    class="VPSidebar"
    view-class="vp-sidebar-view"
    :class="{ open }"
    @click.stop
  >
    <div class="curtain" />

    <nav
      ref="sidebarNavEl"
      class="vp-sidebar-nav"
      id="VPSidebarNav"
      aria-labelledby="sidebar-aria-label"
      tabindex="-1"
    >
      <span class="visually-hidden" id="sidebar-aria-label">
        Sidebar Navigation
      </span>

      <slot name="sidebar-nav-before" />
      <VPSidebarGroup :items="sidebarGroupsWithHints" :key="key" />
      <slot name="sidebar-nav-after" />
      <div class="sidebar-marker-layer" aria-hidden="true">
        <Transition name="sidebar-marker">
          <div
            v-if="marker"
            :key="marker.id"
            class="sidebar-active-marker"
            :class="{ 'is-moving': marker.move }"
            :style="{ transform: `translate(${marker.x}px, ${marker.y}px)` }"
          />
        </Transition>
      </div>
    </nav>
  </ElScrollbar>
</template>

<style lang="scss">
.VPSidebar {
  // Overrides the relative position of the ElScrollbar root.
  position: fixed !important;
  padding: 0 32px;
  top: var(--vp-layout-top-height, 0px);
  bottom: 0;
  left: 0;
  z-index: var(--vp-z-index-sidebar);
  width: calc(100vw - 64px);
  max-width: 320px;
  background-color: var(--vp-sidebar-bg-color);
  opacity: 0;
  box-shadow: var(--vp-c-shadow-3);
  overflow-x: hidden;
  overflow-y: auto;
  transform: translateX(-100%);
  transition: opacity 0.5s, transform 0.25s ease;
}

// The vertical padding is inside the scrolled content, so the scrollbar spans the full height.
// The bottom padding includes the 4px margin that the last item no longer has.
.vp-sidebar-view {
  padding: 32px 0 36px;
  overflow-x: hidden;
}

.VPSidebar.open {
  opacity: 1;
  visibility: visible;
  transform: translateX(0);
  transition: opacity 0.25s,
              transform 0.5s cubic-bezier(0.19, 1, 0.22, 1);
}

.dark .VPSidebar {
  box-shadow: var(--vp-shadow-1);
}

@media (min-width: 960px) {
  .VPSidebar {
    width: var(--vp-sidebar-width);
    max-width: 100%;
    opacity: 1;
    visibility: visible;
    box-shadow: none;
    transform: translateX(0);
  }

  // The scroll container starts below the navigation bar, so that the scrollbar is not covered by it.
  .VPSidebar.el-scrollbar {
    top: calc(var(--vp-layout-top-height, 0px) + var(--vp-nav-height));
    // Spans from `top` to `bottom`, instead of the 100% height of `.el-scrollbar`.
    height: auto;
  }

  .vp-sidebar-view {
    padding-top: 0;
    padding-bottom: 36px;
  }
}

@media (min-width: 1440px) {
  .VPSidebar {
    padding-left: max(32px, calc((100% - (var(--vp-layout-max-width) - 64px)) / 2));
    width: calc((100% - (var(--vp-layout-max-width) - 64px)) / 2 + var(--vp-sidebar-width) - 32px);
  }
}

@media (min-width: 960px) {
  // Nothing scrolls behind the navigation bar, so the curtain covering it is not needed.
  .curtain {
    display: none;
  }
}

.vp-sidebar-nav {
  position: relative;
  outline: 0;
}

.vp-sidebar-nav > .group + .group {
  margin-top: 16px;
}

// A divider is 16px below the last item of a group (its 4px margin collapses into the 16px
// margin above) and 12px + 4px above the title of the next group. The selector outweighs the
// scoped 10px padding of VPSidebarGroup.
.VPSidebar .vp-sidebar-nav > .group {
  padding-top: 12px;
}

.group .VPSidebarItem.level-0 {
  padding-bottom: 0;

  > .item > .text {
    padding: 0;
    margin: 4px 0;
  }

  // The items of a group form a block formatting context, so the bottom margin of its last item
  // would add to the 16px margin above the next divider.
  > .items > li > .VPSidebarItem:last-child {
    margin-bottom: 0;
  }

  // The title of a clickable group starts at the top of its item, as the other titles do;
  // its bottom padding still separates it from the first child.
  > .item > .link > .text {
    padding-top: 0;
  }
}
</style>
