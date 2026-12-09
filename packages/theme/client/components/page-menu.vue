<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useId } from 'vue'
import { useData, withBase } from 'vitepress'
import iconCheck from '../icons/check.svg?raw'
import iconChevron from '../icons/chevron.svg?raw'
import iconCopy from '../icons/copy.svg?raw'
import iconExternal from '../icons/external.svg?raw'
import iconMarkdown from '../icons/markdown.svg?raw'

/** Duration of the "Copied" feedback, in milliseconds. */
const feedbackDuration = 2000

const { page } = useData()

// The Markdown output of a page is emitted at its route.
const markdownUrl = computed(() => withBase('/' + page.value.relativePath))

const isOpen = ref(false)
const copied = ref(false)
const container = ref<HTMLElement>()
const trigger = ref<HTMLButtonElement>()
const menu = ref<HTMLElement>()
const menuId = useId()
let hovering = false
let timer: ReturnType<typeof setTimeout> | undefined

async function copyPage() {
  try {
    const response = await fetch(markdownUrl.value)
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
    await navigator.clipboard.writeText(await response.text())
    copied.value = true
    clearTimeout(timer)
    timer = setTimeout(() => (copied.value = false), feedbackDuration)
  } catch (error) {
    console.error('Failed to copy the page:', error)
  }
  close()
}

function viewMarkdown() {
  window.open(markdownUrl.value, '_blank', 'noopener')
  close()
}

function close() {
  isOpen.value = false
}

function openOnHover(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return
  hovering = true
  isOpen.value = true
}

function closeOnLeave(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return
  hovering = false
  // Keep the menu open while the keyboard focus is inside it.
  if (!menu.value?.contains(document.activeElement)) close()
}

function toggle(event: MouseEvent) {
  // A click right after hovering keeps the menu open; touch and keyboard clicks toggle it.
  isOpen.value = event.detail > 0 && hovering ? true : !isOpen.value
}

function onFocusOut(event: FocusEvent) {
  if (!hovering && !container.value?.contains(event.relatedTarget as Node | null)) close()
}

function onEscape() {
  close()
  trigger.value?.focus()
}

function onClickOutside(event: MouseEvent) {
  if (container.value && !container.value.contains(event.target as Node)) close()
}

onMounted(() => document.addEventListener('click', onClickOutside))
onUnmounted(() => {
  document.removeEventListener('click', onClickOutside)
  clearTimeout(timer)
})
</script>

<template>
  <div
    ref="container"
    class="page-menu"
    @pointerleave="closeOnLeave"
    @focusout="onFocusOut"
    @keydown.esc.stop.prevent="onEscape"
  >
    <div class="trigger">
      <button type="button" class="main" aria-label="Copy page" @click="copyPage">
        <span class="icon" aria-hidden="true" v-html="copied ? iconCheck : iconCopy"></span>
        <span class="label" aria-hidden="true">{{ copied ? 'Copied' : 'Copy page' }}</span>
      </button>
      <span class="divider"></span>
      <button
        ref="trigger"
        type="button"
        class="chevron-wrapper"
        aria-label="More options"
        :aria-expanded="isOpen"
        :aria-controls="menuId"
        @pointerenter="openOnHover"
        @click.stop="toggle"
      >
        <span class="icon chevron" :class="{ open: isOpen }" aria-hidden="true" v-html="iconChevron"></span>
      </button>
    </div>

    <span class="visually-hidden" role="status">{{ copied ? 'Page copied to clipboard' : '' }}</span>

    <Transition name="page-menu">
      <div v-if="isOpen" class="menu-wrapper">
        <div :id="menuId" ref="menu" class="menu">
          <button type="button" class="menu-item" @click="viewMarkdown">
            <span class="icon" aria-hidden="true" v-html="iconMarkdown"></span>
            View as Markdown
            <span class="icon external" aria-hidden="true" v-html="iconExternal"></span>
          </button>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.page-menu {
  position: relative;
  flex: none;
}

.trigger {
  display: flex;
  align-items: stretch;
  overflow: hidden;
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
  color: var(--vp-c-text-1);
  font-size: 13px;
}

.main {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  font-size: inherit;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
}

.divider {
  align-self: center;
  width: 1px;
  height: 20px;
  background: var(--vp-c-divider);
  opacity: 0.6;
}

.chevron-wrapper {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 8px;
  cursor: pointer;
}

/* The menu grows leftwards from the right edge of the content. */
.menu-wrapper {
  position: absolute;
  top: 100%;
  right: 0;
  z-index: 100;
  min-width: 180px;
  /* The gap belongs to the hover area, so moving from the chevron into the menu keeps it open. */
  padding-top: 4px;
}

.menu {
  overflow: hidden;
  /* The vertical padding and the item height match the navbar flyouts (styles/navbar.scss). */
  padding: 8px 0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-elv);
  box-shadow: var(--vp-shadow-3);
}

.page-menu-enter-from,
.page-menu-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.96);
}

.page-menu-leave-active {
  pointer-events: none;
}

.menu-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 4px 16px;
  color: var(--vp-c-text-1);
  font-size: 13px;
  line-height: 24px;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.icon {
  flex: none;
  width: 16px;
  height: 16px;
}

/* SVG inserted by v-html has no scoped attribute. */
.icon :deep(svg) {
  display: block;
  width: 100%;
  height: 100%;
}

.icon.external {
  margin-left: auto;
  opacity: 0.6;
}

.menu-item:hover .icon.external {
  opacity: 1;
}

.chevron.open {
  transform: rotate(180deg);
}

.main:hover,
.chevron-wrapper:hover {
  background: var(--vp-c-bg-soft);
}

.menu-item:hover,
.menu-item:focus-visible {
  background: var(--vp-c-default-soft);
}

.trigger:hover {
  border-color: var(--vp-c-brand-1);
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

@media (prefers-reduced-motion: no-preference) {
  .page-menu-enter-active,
  .page-menu-leave-active {
    transform-origin: top right;
    transition:
      opacity 0.18s cubic-bezier(0.4, 0, 0.2, 1),
      transform 0.18s cubic-bezier(0.4, 0, 0.2, 1);
  }

  .trigger,
  .main,
  .chevron-wrapper,
  .menu-item,
  .chevron,
  .icon.external {
    transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1);
  }
}

/* On narrow screens, only the icon remains beside the title. */
@media (max-width: 640px) {
  .label {
    display: none;
  }

  .main {
    padding: 6px 8px;
  }
}
</style>
