<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { useDisplayPrecision } from '@/composables/useDisplayPrecision'
import {
  dimensionEndHost,
  placeDimensionEnd,
  releaseDimensionEnd,
  slideDimensionEnd,
} from '@/engine/dimensionEnds'
import type { DimensionEndIndex } from '@/engine/dimensionEnds'
import type { Dimension, Wall } from '@/types/plan'
import { formatFeetInches, parseFeetInches } from '@/utils/units'

type Field = 'x' | 'y' | 't'

const AXES = [
  { id: 'x', label: 'X' },
  { id: 'y', label: 'Y' },
] as const

const LENGTH_HINT = "Enter a length like 12 or -1'0."
const ZERO_LENGTH_HINT =
  'Both ends would be at the same point. Type another value, or change the other coordinate too.'

const props = defineProps<{
  /** The dimension with its anchored ends already resolved. */
  dimension: Dimension
  end: DimensionEndIndex
  /** All walls, to resolve the segment the end is anchored along. */
  walls: readonly Wall[]
}>()

const emit = defineEmits<{
  /** Whole-dimension replacement, one undo step each. */
  'update-dimension': [dimension: Dimension]
}>()

const precisionIn = useDisplayPrecision()

const group = ref<HTMLElement | null>(null)
const drafts = ref<Record<Field, string>>({ x: '', y: '', t: '' })
const invalidFields = ref<ReadonlySet<Field>>(new Set())
const error = ref<string | null>(null)

const name = computed(() => `P${props.end}`)
const point = computed(() => (props.end === 1 ? props.dimension.p1 : props.dimension.p2))
const anchor = computed(() => (props.end === 1 ? props.dimension.anchor1 : props.dimension.anchor2))
const host = computed(() => dimensionEndHost(props.dimension, props.end, props.walls))

/** What the end follows (spec S8): the geometry it was snapped to, or nothing. */
const anchorLabel = computed(() => {
  if (!anchor.value) return 'free point'
  if (anchor.value.kind === 'vertex') return 'on a wall vertex'
  if (anchor.value.kind === 'face_end' || anchor.value.kind === 'face_corner') {
    return 'on a wall corner'
  }
  return anchor.value.side === null ? 'on a wall line' : 'on a wall face'
})

/** The dimension and the geometry its end follows: typed values are meant for these alone. */
const subject = computed(() => {
  const followed = anchor.value
  const parts: unknown[] = [props.dimension.id, followed?.kind, followed?.wall_id]
  if (followed?.kind === 'segment') parts.push(followed.segment_index, followed.side)
  return JSON.stringify(parts)
})

function format(lengthIn: number): string {
  return formatFeetInches(lengthIn, precisionIn.value)
}

function refuse(message: string | null, fields: Iterable<Field> = []): void {
  error.value = message
  invalidFields.value = new Set(fields)
}

/**
 * Applies both coordinates at once: one refused for landing on the other end
 * stays typed, and goes through as soon as the other coordinate moves away.
 */
function applyPoint(): void {
  const target = { ...point.value }
  const typed: Field[] = []
  const unreadable: Field[] = []
  for (const { id } of AXES) {
    if (drafts.value[id].trim() === '') continue
    const parsed = parseFeetInches(drafts.value[id])
    if (parsed === null) {
      unreadable.push(id)
      continue
    }
    target[id] = parsed
    typed.push(id)
  }
  refuse(unreadable.length > 0 ? LENGTH_HINT : null, unreadable)
  if (typed.length === 0) return

  const edit = placeDimensionEnd(props.dimension, props.end, target)
  if (edit.status !== 'ok') {
    refuse(ZERO_LENGTH_HINT, [...unreadable, ...typed])
    return
  }
  const moved = target.x !== point.value.x || target.y !== point.value.y
  for (const id of typed) drafts.value[id] = ''
  if (moved) emit('update-dimension', edit.dimension)
}

function applyDistance(): void {
  const followed = anchor.value
  if (followed?.kind !== 'segment') return
  refuse(null)
  if (drafts.value.t.trim() === '') return
  const parsed = parseFeetInches(drafts.value.t)
  if (parsed === null) {
    refuse("Enter a distance like 2'6 or 18.", ['t'])
    return
  }
  const edit = slideDimensionEnd(
    props.dimension,
    props.end,
    parsed,
    props.walls,
    precisionIn.value / 2,
  )
  if (edit.status === 'off_segment') {
    refuse(`Enter a distance from 0 to ${format(edit.lengthIn)}, the segment's length.`, ['t'])
    return
  }
  if (edit.status === 'zero_length') {
    refuse('Both ends would be at the same point. Type another distance.', ['t'])
    return
  }
  drafts.value.t = ''
  const settled = props.end === 1 ? edit.dimension.anchor1 : edit.dimension.anchor2
  if (settled?.kind === 'segment' && settled.t !== followed.t) {
    emit('update-dimension', edit.dimension)
  }
}

/** Frees the end. Its button goes away with the anchor, so focus moves to the group. */
function release(): void {
  group.value?.focus()
  emit('update-dimension', releaseDimensionEnd(props.dimension, props.end))
}

watch(subject, () => {
  drafts.value = { x: '', y: '', t: '' }
  refuse(null)
})
</script>

<template>
  <div
    ref="group"
    role="group"
    :aria-label="`Endpoint ${name}`"
    tabindex="-1"
    class="flex flex-col gap-1 outline-none"
  >
    <div class="flex items-center gap-2">
      <span class="text-ink">{{ name }}</span>
      <span class="text-ink-muted flex-1">{{ anchorLabel }}</span>
      <button
        v-if="anchor"
        type="button"
        class="border-line text-ink-muted hover:text-ink rounded-md border px-2 py-0.5 transition-colors"
        title="Make this end a free point where it stands: it stops following the wall and its coordinates become editable"
        :aria-label="`Release ${name} to a free point`"
        @click="release"
      >
        Release
      </button>
    </div>

    <p v-if="anchor" class="text-ink-muted tabular-nums">
      {{ format(point.x) }}, {{ format(point.y) }}
    </p>
    <div v-else class="flex gap-1.5">
      <label v-for="axis in AXES" :key="axis.id" class="flex min-w-0 flex-1 items-center gap-1.5">
        <span class="text-ink-muted">{{ axis.label }}</span>
        <input
          v-model="drafts[axis.id]"
          type="text"
          :placeholder="format(point[axis.id])"
          class="border-line focus:border-accent w-full min-w-0 rounded-md border px-2 py-1 outline-none"
          :class="invalidFields.has(axis.id) ? 'border-danger' : ''"
          :aria-invalid="invalidFields.has(axis.id)"
          :aria-label="`${name} ${axis.label} in feet and inches`"
          @keydown.enter.prevent="applyPoint"
          @blur="applyPoint"
        />
      </label>
    </div>

    <label v-if="host" class="flex items-center gap-1.5">
      <span class="text-ink-muted shrink-0">From segment start</span>
      <input
        v-model="drafts.t"
        type="text"
        :placeholder="format(host.t)"
        class="border-line focus:border-accent w-full min-w-0 rounded-md border px-2 py-1 outline-none"
        :class="invalidFields.has('t') ? 'border-danger' : ''"
        :aria-invalid="invalidFields.has('t')"
        :aria-label="`${name} distance from the segment start in feet and inches`"
        @keydown.enter.prevent="applyDistance"
        @blur="applyDistance"
      />
    </label>

    <p v-if="error" role="alert" class="text-danger">{{ error }}</p>
  </div>
</template>
