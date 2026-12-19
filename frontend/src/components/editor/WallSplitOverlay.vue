<script setup lang="ts">
import { computed } from 'vue'

import type { WallSplitTarget } from '@/composables/useWallSplitPick'
import { distance, scale, sub, add } from '@/utils/geometry'

/** Screen px the cut tick reaches past each face, so it reads on a thin wall. */
const TICK_OVERSHOOT_PX = 5
/** Screen radius of the marker drawn at a vertex cut. */
const VERTEX_MARKER_PX = 6

const props = defineProps<{
  target: WallSplitTarget
  /** World-unit stroke width rendering as ~1px on screen. */
  hairline: number
}>()

/** The tick across the body, stretched past both faces. */
const tick = computed(() => {
  const line = props.target.tick
  if (!line) return null
  const length = distance(line.a, line.b)
  if (length === 0) return null
  const reach = scale(sub(line.b, line.a), (TICK_OVERSHOOT_PX * props.hairline) / length)
  return { a: sub(line.a, reach), b: add(line.b, reach) }
})

const toneClasses = computed(() =>
  props.target.refusal === null
    ? { stroke: 'stroke-accent-strong', fill: 'fill-accent-strong' }
    : { stroke: 'stroke-danger', fill: 'fill-danger' },
)
</script>

<template>
  <g
    :aria-label="target.refusal === null ? 'Split point' : `Split refused: ${target.refusal}`"
    class="pointer-events-none"
  >
    <line
      v-if="tick"
      :x1="tick.a.x"
      :y1="tick.a.y"
      :x2="tick.b.x"
      :y2="tick.b.y"
      :class="toneClasses.stroke"
      :stroke-width="2 * hairline"
      stroke-linecap="round"
    />
    <circle
      v-else
      :cx="target.point.x"
      :cy="target.point.y"
      :r="VERTEX_MARKER_PX * hairline"
      class="fill-surface"
      :class="toneClasses.stroke"
      :stroke-width="2 * hairline"
    />
    <circle
      :cx="target.point.x"
      :cy="target.point.y"
      :r="1.5 * hairline"
      :class="toneClasses.fill"
    />
  </g>
</template>
