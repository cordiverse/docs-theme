import type { PageRef } from './plugins/page-graph/types.ts'

// Added in `transformPageData` (see site.ts).
declare module 'vitepress' {
  interface PageData {
    /** Internal links of the page, in tree order; links to missing pages come last. */
    outlinks?: PageRef[]
    /** Pages linking to the page, in tree order. */
    backlinks?: PageRef[]
    /** External links of the page, by title. */
    externalLinks?: PageRef[]
    /** GitHub repository and repository path of the page source. */
    source?: { repo: string; path: string }
  }
}

export {}
