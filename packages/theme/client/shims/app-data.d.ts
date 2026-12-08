declare module 'vitepress/dist/client/app/data.js' {
  import type { ShallowRef } from 'vue'
  import type { SiteData } from 'vitepress'

  /** The site data of the VitePress app, which `useData()` derives from. */
  export const siteDataRef: ShallowRef<SiteData>
}
