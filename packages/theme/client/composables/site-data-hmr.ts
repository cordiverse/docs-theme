import { siteDataRef } from 'vitepress/dist/client/app/data.js'
import { SITE_DATA_EVENT, type SiteDataPayload } from '../../src/plugins/page-graph/types.ts'

// VitePress does not accept updates of its site data module. Replacing the value of the
// site data ref (whose theme config is read-only) lets the default theme re-render the
// sidebar and navigation without a full reload.
if (import.meta.hot) {
  import.meta.hot.on(SITE_DATA_EVENT, ({ sidebar, nav }: SiteDataPayload) => {
    const current = siteDataRef.value
    siteDataRef.value = { ...current, themeConfig: { ...current.themeConfig, sidebar, nav } }
  })
}
