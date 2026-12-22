<script setup lang="ts">
import { Lock, LockOpen } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { Component } from 'vue'

import { setAllSegmentLocks, setSegmentLock } from '@/engine/wallSegments'
import type { Wall } from '@/types/plan'

/** Space kept between the menu and the window's edges. */
const WINDOW_MARGIN_PX = 8

const props = defineProps<{
  wall: Wall
  segmentIndex: number
  /** Where the menu opens, in window pixels. */
  x: number
  y: number
}>()

const emit = defineEmits<{
  /** Whole-wall replacement, one undo step, as in the wall inspector. */
  'update-wall': [wall: Wall]
  close: []
}>()

interface MenuAction {
  label: string
  icon: Component
  /** The wall after the action: the same object when there is nothing to change. */
  result: Wall
}

const menu = ref<HTMLElement | null>(null)
const position = ref({ left: props.x, top: props.y })

const actions = computed<MenuAction[]>(() => {
  const { wall, segmentIndex } = props
  const locked = wall.locked_segments.includes(segmentIndex)
  return [
    {
      label: `${locked ? 'Unlock' : 'Lock'} segment ${segmentIndex + 1}`,
      icon: locked ? LockOpen : Lock,
      result: setSegmentLock(wall, segmentIndex, !locked),
    },
    { label: 'Lock all', icon: Lock, result: setAllSegmentLocks(wall, true) },
    { label: 'Unlock all', icon: LockOpen, result: setAllSegmentLocks(wall, false) },
  ]
})

function choose(action: MenuAction): void {
  emit('update-wall', action.result)
  emit('close')
}

function enabledItems(): HTMLButtonElement[] {
  return [...(menu.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
}

function moveFocus(key: string): void {
  const items = enabledItems()
  const current = items.findIndex((item) => item === document.activeElement)
  const last = items.length - 1
  const next: Record<string, number> = {
    ArrowDown: current >= last ? 0 : current + 1,
    ArrowUp: current <= 0 ? last : current - 1,
    Home: 0,
    End: last,
  }
  items[next[key]]?.focus()
}

function onMenuKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Tab') emit('close')
  else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) moveFocus(event.key)
  else return
  event.preventDefault()
}

/** On the window, so that Esc closes the menu even once it lost the focus. */
function onWindowKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  emit('close')
}

function onWindowPointerDown(event: Event): void {
  if (event.target instanceof Node && menu.value?.contains(event.target)) return
  emit('close')
}

onMounted(() => {
  window.addEventListener('keydown', onWindowKeyDown, true)
  window.addEventListener('pointerdown', onWindowPointerDown, true)
  const el = menu.value
  if (!el) return
  const maxLeft = window.innerWidth - el.offsetWidth - WINDOW_MARGIN_PX
  const maxTop = window.innerHeight - el.offsetHeight - WINDOW_MARGIN_PX
  position.value = {
    left: Math.max(WINDOW_MARGIN_PX, Math.min(props.x, maxLeft)),
    top: Math.max(WINDOW_MARGIN_PX, Math.min(props.y, maxTop)),
  }
  enabledItems()[0]?.focus({ preventScroll: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeyDown, true)
  window.removeEventListener('pointerdown', onWindowPointerDown, true)
})
</script>

<template>
  <Teleport to="body">
    <!-- Keys stop here: Space would arm the pan, letters would switch tools. -->
    <div
      ref="menu"
      role="menu"
      aria-label="Wall segment"
      class="border-line bg-surface shadow-panel fixed z-30 flex min-w-44 flex-col rounded-md border p-1 text-xs"
      :style="{ left: `${position.left}px`, top: `${position.top}px` }"
      @keydown.stop="onMenuKeyDown"
      @contextmenu.prevent
    >
      <button
        v-for="action in actions"
        :key="action.label"
        type="button"
        role="menuitem"
        tabindex="-1"
        :disabled="action.result === wall"
        class="text-ink hover:bg-canvas focus:bg-canvas flex items-center gap-2 rounded px-2 py-1.5 text-left outline-none disabled:opacity-40"
        @click="choose(action)"
      >
        <component :is="action.icon" :size="13" aria-hidden="true" />
        {{ action.label }}
      </button>
    </div>
  </Teleport>
</template>
