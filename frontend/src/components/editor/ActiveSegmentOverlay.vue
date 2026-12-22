<script setup lang="ts">
import { computed } from 'vue'

import type { Point, Wall } from '@/types/plan'
import {
  add,
  lerp,
  normalize,
  perpendicular,
  scale,
  sub,
  wallFaceOffsets,
  wallSegmentSpan,
} from '@/utils/geometry'

const HIGHLIGHT_PX = 5
const TEXT_FONT_PX = 13
/** Screen distance of the typed text from the wall's left face. */
const TEXT_GAP_PX = 14
/** Past this sideways lean the text grows away from the wall instead of across it. */
const SIDEWAYS_LEAN = 0.5

const props = defineProps<{
  wall: Wall
  segmentIndex: number
  /** The length typed so far, or null when nothing is typed. */
  typed: string | null
  /** World-unit stroke width rendering as ~1px on screen. */
  hairline: number
}>()

interface SegmentView {
  a: Point
  b: Point
  textAt: Point
  textAnchor: 'start' | 'middle' | 'end'
}

const view = computed<SegmentView | null>(() => {
  const span = wallSegmentSpan(props.wall, props.segmentIndex)
  if (!span) return null
  const outward = perpendicular(normalize(sub(span.b, span.a)))
  const [leftFaceIn] = wallFaceOffsets(props.wall.reference, props.wall.thickness_in)
  return {
    a: span.a,
    b: span.b,
    textAt: add(
      lerp(span.a, span.b, 0.5),
      scale(outward, leftFaceIn + TEXT_GAP_PX * props.hairline),
    ),
    textAnchor: outward.x > SIDEWAYS_LEAN ? 'start' : outward.x < -SIDEWAYS_LEAN ? 'end' : 'middle',
  }
})
</script>

<template>
  <g v-if="view" aria-label="Active segment" pointer-events="none">
    <line
      :x1="view.a.x"
      :y1="view.a.y"
      :x2="view.b.x"
      :y2="view.b.y"
      class="stroke-accent-strong"
      :stroke-width="HIGHLIGHT_PX * hairline"
      stroke-linecap="round"
    />
    <text
      v-if="typed !== null"
      :x="view.textAt.x"
      :y="view.textAt.y"
      :font-size="TEXT_FONT_PX * hairline"
      :text-anchor="view.textAnchor"
      dominant-baseline="middle"
      paint-order="stroke"
      :stroke-width="4 * hairline"
      class="stroke-surface fill-accent-strong font-semibold select-none"
    >
      {{ typed }} ⏎
    </text>
  </g>
</template>
