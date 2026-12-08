import { watch } from 'vue'

/**
 * Keeps the active item of a navigation container centered by scrolling only that container,
 * unlike `scrollIntoView`, which also scrolls the document.
 * - The first alignment and alignments after resizing are instant; others are smooth unless
 *   reduced motion is preferred.
 * - Repeated updates of the same active item do not scroll again.
 * - When `shouldScroll` returns false, the new active item is recorded without scrolling.
 */
export function useActiveItemScroll(
  viewport: () => HTMLElement | null | undefined,
  selector: string,
  shouldScroll: () => boolean = () => true,
) {
  watch(viewport, (value, _, onCleanup) => {
    if (!value) return
    const container = value
    let previous: Element | null = null
    let initialized = false
    let frame = 0
    let resized = false

    function align() {
      frame = 0
      const resize = resized
      resized = false
      const active = container.querySelector<HTMLElement>(selector)
      if (!active) {
        previous = null
        return
      }
      if (!container.clientHeight || !active.getClientRects().length) return
      if (!shouldScroll()) {
        previous = active
        initialized = true
        return
      }
      if (active === previous && !resize) return

      const box = container.getBoundingClientRect()
      const item = active.getBoundingClientRect()
      const style = getComputedStyle(container)
      const topPadding = Number.parseFloat(style.scrollPaddingTop) || 0
      const bottomPadding = Number.parseFloat(style.scrollPaddingBottom) || 0
      const center = box.top + container.clientTop + (container.clientHeight + topPadding - bottomPadding) / 2
      const top = Math.max(0, Math.min(container.scrollHeight - container.clientHeight,
        container.scrollTop + item.top + item.height / 2 - center))
      const smooth = initialized && !resize && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      previous = active
      initialized = true
      container.scrollTo({ top, behavior: smooth ? 'smooth' : 'instant' })
    }

    function schedule(resize = false) {
      resized ||= resize
      if (!frame) frame = requestAnimationFrame(align)
    }

    // VitePress toggles the active class directly.
    const mutations = new MutationObserver(() => schedule())
    mutations.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
    const sizes = new ResizeObserver(() => schedule(true))
    sizes.observe(container)
    schedule()
    onCleanup(() => {
      mutations.disconnect()
      sizes.disconnect()
      cancelAnimationFrame(frame)
    })
  }, { immediate: true, flush: 'post' })
}
