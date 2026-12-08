declare module 'vitepress/dist/client/theme-default/composables/layout.js' {
  import type { ComputedRef } from 'vue'
  import type { DefaultTheme } from 'vitepress/theme'

  export function useLayout(): {
    isHome: ComputedRef<boolean>
    hasSidebar: ComputedRef<boolean>
    isSidebarEnabled: ComputedRef<boolean>
    hasAside: ComputedRef<boolean>
    leftAside: ComputedRef<boolean>
    hasLocalNav: ComputedRef<boolean>
    sidebarGroups: ComputedRef<DefaultTheme.SidebarItem[]>
  }
}

declare module 'vitepress/dist/client/theme-default/support/sidebar.js' {
  import type { DefaultTheme } from 'vitepress/theme'

  export function getSidebar(
    sidebar: DefaultTheme.Sidebar | undefined,
    path: string,
  ): DefaultTheme.SidebarItem[]
}

declare module 'vitepress/dist/client/theme-default/composables/scroll-lock.js' {
  import type { WritableComputedRef } from 'vue'

  /** The reference-counted scroll lock of the default theme, shared by its overlays. */
  export function useBodyScrollLock(): WritableComputedRef<boolean>
}
