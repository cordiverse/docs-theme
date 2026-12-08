import type { DefineComponent } from 'vue'
import type { DefaultTheme } from 'vitepress/theme'

declare const VPSidebarGroup: DefineComponent<{
  items: DefaultTheme.SidebarItem[]
}>

export default VPSidebarGroup
