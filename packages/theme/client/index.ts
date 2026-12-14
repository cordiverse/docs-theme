import TwoslashFloatingVue from '@shikijs/vitepress-twoslash/client'
import type { Theme } from 'vitepress'
import DefaultTheme from 'vitepress/theme'
import Breadcrumb from './components/breadcrumb.vue'
import Diagram from './components/diagram.vue'
import DiagramLink from './components/diagram-link.vue'
import DiagramNode from './components/diagram-node.vue'
import Layout from './components/layout.vue'
import PageMenu from './components/page-menu.vue'
// Applies dev updates of the sidebar and navigation; inert in production builds.
import './composables/site-data-hmr.ts'
// In an integrated terminal of VSCode, opens the source links of API entries locally.
import './composables/open-in-vscode.ts'
import './styles/layout.scss'
import './styles/navbar.scss'
import './styles/aside.scss'
import './styles/doc.scss'
import './style.css'
// Twoslash popups of `twoslash` fences.
import '@shikijs/vitepress-twoslash/style.css'
import './styles/twoslash.css'

export default {
  extends: DefaultTheme,
  Layout,
  enhanceApp({ app }) {
    app.use(TwoslashFloatingVue)
    app.component('Breadcrumb', Breadcrumb)
    app.component('Diagram', Diagram)
    app.component('DiagramLink', DiagramLink)
    app.component('DiagramNode', DiagramNode)
    app.component('PageMenu', PageMenu)
  },
} satisfies Theme
