import type { DefineComponent } from 'vue'

/** The props in use; see `src/scrollbar.ts` of the package for the full definition. */
declare const ElScrollbar: DefineComponent<{
  tag?: string
  viewClass?: string
  native?: boolean
  always?: boolean
}>

export default ElScrollbar
