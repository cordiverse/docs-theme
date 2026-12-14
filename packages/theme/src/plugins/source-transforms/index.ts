import type MarkdownIt from 'markdown-it'
import { pageFile } from './page-file.ts'

/**
 * Output for which a page source is transformed:
 * - `html`: the source parsed by markdown-it for the HTML page, the local search index and the page graph;
 * - `markdown`: the per-page Markdown output.
 */
export type SourceTarget = 'html' | 'markdown'

export interface SourceContext {
  /**
   * Path of the page relative to `srcDir`, in POSIX form, such as `guide/cordis/index.md`.
   * It is also the path of the page's URL and of its Markdown output.
   */
  file: string
  target: SourceTarget
}

/**
 * Stages of the source pipeline, in execution order. Transforms run by stage, and in
 * registration order within a stage. Transforms should preserve the line numbers of the content
 * they do not replace, as later stages report errors by line.
 * - `Audience`: select `<llm-only>` and `<llm-exclude>` content for the target, replacing removed
 *   lines by blank lines; later stages see Markdown without these tags.
 * - `Containers`: rewrite the containers written in the source, such as `::: see`, before the
 *   directives generate containers of their own.
 * - `Directives`: generate Markdown from directives, such as `::: api <entry id>`;
 *   generated content may contain links handled by later stages.
 * - `References`: resolve link schemes other than `doc:` into `doc:` links or plain links,
 *   such as `api:<entry id>`.
 * - `Links`: expand `doc:` links into relative links and check that relative links stay
 *   within their source.
 * - `Components`: render the components whose attributes refer to pages, such as
 *   `<Breadcrumb href="...">`, from the links that the earlier stages resolved.
 */
export const Stage = {
  Audience: 100,
  Containers: 150,
  Directives: 200,
  References: 300,
  Links: 400,
  Components: 500,
} as const

export interface SourceTransform {
  /** Name shown in error messages. */
  name: string
  /** Position in the pipeline, usually a value of {@link Stage}. */
  stage: number
  /**
   * Returns the transformed source, which includes the frontmatter.
   * Throws an error with the locations of invalid content.
   */
  transform: (source: string, ctx: SourceContext) => string
}

export interface PipelineContext {
  /** Absolute VitePress source directory. */
  srcDir: string
}

/**
 * The ordered source transforms shared by the HTML pages and the Markdown output.
 * Both apply the same transforms to the full page source (including the frontmatter)
 * and differ only in {@link SourceContext.target}.
 */
export class SourcePipeline {
  private transforms: SourceTransform[] = []

  constructor(private ctx: PipelineContext) {}

  /** Adds a transform; transforms of the same stage run in registration order. */
  register(transform: SourceTransform) {
    // A stable sort keeps the registration order within a stage.
    this.transforms = [...this.transforms, transform].sort((a, b) => a.stage - b.stage)
  }

  /** Applies all transforms to a page source. */
  run(source: string, ctx: SourceContext) {
    for (const { transform } of this.transforms) source = transform(source, ctx)
    return source
  }

  /**
   * Markdown plugin that applies the pipeline with the `html` target before parsing.
   * Wrapping `parse` rather than adding a core rule keeps the frontmatter in the source,
   * so that reported line numbers match the file.
   */
  markdown = (md: MarkdownIt) => {
    const parse = md.parse.bind(md)
    md.parse = (src, env) => {
      const file = pageFile(env, this.ctx.srcDir)
      return parse(file ? this.run(src, { file, target: 'html' }) : src, env)
    }
  }
}
