<script setup lang="ts">
import { computed } from 'vue'

import ActiveSegmentOverlay from '@/components/editor/ActiveSegmentOverlay.vue'
import TempDimensionChips from '@/components/editor/TempDimensionChips.vue'
import type { LockFlash, SelectToolPreview } from '@/composables/useSelectTool'
import { useEditorStore } from '@/stores/editor'
import type { Wall } from '@/types/plan'

const HANDLE_HALF_PX = 3.5

const props = defineProps<{
  preview: SelectToolPreview
  /** Locked-segment refusal flashes to highlight (select tool + inspector). */
  flashes: readonly LockFlash[]
  /** World-unit stroke width rendering as ~1px on screen. */
  hairline: number
}>()

const editorStore = useEditorStore()

const activeWall = computed<Wall | null>(() => {
  void editorStore.documentVersion
  const wallId = props.preview.activeSegment?.wallId
  return editorStore.document?.walls.find((wall) => wall.id === wallId) ?? null
})

interface FlashLine {
  key: string
  x1: number
  y1: number
  x2: number
  y2: number
}

const flashLines = computed<FlashLine[]>(() => {
  void editorStore.documentVersion
  const walls = editorStore.document?.walls ?? []
  const lines: FlashLine[] = []
  for (const flash of props.flashes) {
    const wall = walls.find((candidate) => candidate.id === flash.wallId)
    if (!wall) continue
    const n = wall.vertices.length
    for (const segment of flash.segments) {
      const a = wall.vertices[segment]
      const b = wall.vertices[(segment + 1) % n]
      if (!a || !b) continue
      lines.push({ key: `${flash.wallId}:${segment}`, x1: a.x, y1: a.y, x2: b.x, y2: b.y })
    }
  }
  return lines
})
</script>

<template>
  <g aria-label="Selection overlay">
    <rect
      v-if="preview.band"
      :x="preview.band.minX"
      :y="preview.band.minY"
      :width="preview.band.maxX - preview.band.minX"
      :height="preview.band.maxY - preview.band.minY"
      class="fill-accent/10 stroke-accent"
      :stroke-width="hairline"
      :stroke-dasharray="`${4 * hairline} ${4 * hairline}`"
    />

    <ActiveSegmentOverlay
      v-if="activeWall && preview.activeSegment"
      :wall="activeWall"
      :segment-index="preview.activeSegment.segmentIndex"
      :typed="preview.activeSegment.typed"
      :hairline="hairline"
    />

    <line
      v-for="flash in flashLines"
      :key="flash.key"
      :x1="flash.x1"
      :y1="flash.y1"
      :x2="flash.x2"
      :y2="flash.y2"
      class="stroke-danger animate-pulse"
      :stroke-width="4 * hairline"
      stroke-linecap="round"
    />

    <TempDimensionChips :chips="preview.chips" :hairline="hairline" />

    <rect
      v-for="handle in preview.handles"
      :key="`${handle.wallId}:${handle.vertexIndex}`"
      :x="handle.point.x - HANDLE_HALF_PX * hairline"
      :y="handle.point.y - HANDLE_HALF_PX * hairline"
      :width="2 * HANDLE_HALF_PX * hairline"
      :height="2 * HANDLE_HALF_PX * hairline"
      class="fill-surface stroke-accent-strong"
      :stroke-width="1.5 * hairline"
    />

    <g aria-label="Dimension end handles">
      <circle
        v-for="handle in preview.dimensionHandles"
        :key="`${handle.dimensionId}:${handle.end}`"
        :cx="handle.point.x"
        :cy="handle.point.y"
        :r="(HANDLE_HALF_PX + 0.5) * hairline"
        class="stroke-accent-strong"
        :class="handle.anchored ? 'fill-accent-strong' : 'fill-surface'"
        :stroke-width="1.5 * hairline"
      >
        <title>{{ handle.anchored ? 'Follows the wall' : 'Free point' }}</title>
      </circle>
    </g>

    <circle
      v-for="endpoint in preview.wireEndpoints"
      :key="`we-${endpoint.x}-${endpoint.y}`"
      :cx="endpoint.x"
      :cy="endpoint.y"
      :r="HANDLE_HALF_PX * hairline"
      class="fill-accent-strong"
    />
    <circle
      v-for="handle in preview.wireHandles"
      :key="`${handle.wireId}:${handle.handleIndex}`"
      :cx="handle.point.x"
      :cy="handle.point.y"
      :r="(HANDLE_HALF_PX + 1) * hairline"
      class="fill-surface stroke-accent-strong"
      :stroke-width="1.5 * hairline"
    />

    <g v-if="preview.underlayRotationHandle" aria-label="Underlay rotation handle">
      <line
        :x1="preview.underlayRotationHandle.anchor.x"
        :y1="preview.underlayRotationHandle.anchor.y"
        :x2="preview.underlayRotationHandle.point.x"
        :y2="preview.underlayRotationHandle.point.y"
        class="stroke-accent-strong"
        :stroke-width="hairline"
      />
      <circle
        :cx="preview.underlayRotationHandle.point.x"
        :cy="preview.underlayRotationHandle.point.y"
        :r="(HANDLE_HALF_PX + 1) * hairline"
        class="fill-surface stroke-accent-strong cursor-grab"
        :stroke-width="1.5 * hairline"
      />
    </g>
  </g>
</template>
