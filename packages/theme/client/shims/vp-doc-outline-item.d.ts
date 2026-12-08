import type { DefineComponent } from 'vue'
import type { DefaultTheme } from 'vitepress/theme'

declare const VPDocOutlineItem: DefineComponent<{
  headers: DefaultTheme.OutlineItem[]
  root?: boolean
}>

export default VPDocOutlineItem
