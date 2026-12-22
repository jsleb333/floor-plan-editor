<script setup lang="ts">
import { FoldHorizontal } from 'lucide-vue-next'
import { computed } from 'vue'

import { useCircuitValidation } from '@/composables/useCircuitValidation'
import { useDeviceVisibility } from '@/composables/useDeviceVisibility'
import { useDisplayPrecision } from '@/composables/useDisplayPrecision'
import { catalogEntry } from '@/devices/catalog'
import { planAcceptClamp } from '@/engine/clampedAttachments'
import type { ClampedAttachment, ClampedTarget } from '@/engine/clampedAttachments'
import { useEditorStore } from '@/stores/editor'
import { useLayersStore } from '@/stores/layers'
import type { Opening, Point } from '@/types/plan'
import { formatFeetInches, formatInches } from '@/utils/units'

interface ClampedRow {
  key: string
  clamped: ClampedAttachment
  name: string
  place: string
  explanation: string
  /** Whether it is shown and its layer unlocked; it is listed but inert otherwise (spec C6/E7). */
  editable: boolean
}

const emit = defineEmits<{
  /** The world point of an entry the user picked, to bring into view. */
  reveal: [point: Point]
}>()

const editorStore = useEditorStore()
const layersStore = useLayersStore()
const precisionIn = useDisplayPrecision()
const { circuitHiddenDeviceIds } = useDeviceVisibility(useCircuitValidation().validation)

const rows = computed<ClampedRow[]>(() =>
  editorStore.clampedAttachments.map((clamped) => ({
    key: Object.values(clamped.target).join(':'),
    clamped,
    name: nameOf(clamped.target),
    place: placeOf(clamped),
    explanation: explain(clamped),
    editable: isEditable(clamped.target),
  })),
)

function isEditable({ kind, id }: ClampedTarget): boolean {
  if (!layersStore.isElementKindEditable(kind)) return false
  return kind !== 'device' || !circuitHiddenDeviceIds.value.has(id)
}

function openingOf(target: ClampedTarget): Opening | undefined {
  return editorStore.document?.openings.find((opening) => opening.id === target.id)
}

function nameOf(target: ClampedTarget): string {
  switch (target.kind) {
    case 'opening':
      return openingOf(target)?.kind === 'window' ? 'Window' : 'Door'
    case 'device': {
      const device = editorStore.document?.devices.find((candidate) => candidate.id === target.id)
      return device ? device.label || catalogEntry(device.type).label : 'Device'
    }
    case 'dimension':
      return `Dimension, end ${target.end}`
  }
}

/** Walls have no names: the thickness and segment number are what the wall inspector shows. */
function placeOf({ wallId, segmentIndex }: ClampedAttachment): string {
  const wall = editorStore.document?.walls.find((candidate) => candidate.id === wallId)
  const thickness = wall ? `${formatInches(wall.thickness_in, precisionIn.value)} wall` : 'Wall'
  return `${thickness}, segment ${segmentIndex + 1}`
}

function explain(clamped: ClampedAttachment): string {
  const { target, problem, storedT, drawnT, segmentLengthIn } = clamped
  if (problem === 'clamped') {
    const shift = formatFeetInches(Math.abs(storedT - drawnT), precisionIn.value)
    return `Drawn ${shift} from where it was placed.`
  }
  const opening = target.kind === 'opening' ? openingOf(target) : undefined
  if (!opening) return 'Its segment has no length, so it is not drawn.'
  const width = formatInches(opening.width_in, precisionIn.value)
  const length = formatInches(segmentLengthIn, precisionIn.value)
  return `${width} wide, wider than its ${length} segment. Lengthen the segment or narrow the opening.`
}

function locate({ clamped, editable }: ClampedRow): void {
  if (!editable) return
  editorStore.select([{ kind: clamped.target.kind, id: clamped.target.id }])
  emit('reveal', clamped.drawnAt)
}

function keep({ clamped, editable }: ClampedRow): void {
  if (!editable || !editorStore.document) return
  const command = planAcceptClamp(editorStore.document, clamped.target)
  if (command) editorStore.mutate(command)
}
</script>

<template>
  <section v-if="rows.length > 0" aria-label="Clamped elements" class="text-xs">
    <h3 class="text-ink flex items-center gap-1 text-sm font-semibold">
      <FoldHorizontal :size="13" class="text-amber-600" aria-hidden="true" />
      Clamped by a short wall ({{ rows.length }})
    </h3>
    <p class="text-ink-muted mt-0.5">
      These no longer fit where they were placed. Lengthen the segment to bring them back, move
      them, or keep them where they are drawn.
    </p>
    <ul class="mt-1.5 flex flex-col gap-1">
      <li v-for="row in rows" :key="row.key" class="flex items-start gap-1">
        <button
          type="button"
          class="hover:bg-canvas min-w-0 flex-1 rounded px-1.5 py-1 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40"
          :disabled="!row.editable"
          :title="row.editable ? 'Select and show it' : 'It is hidden or its layer is locked'"
          @click="locate(row)"
        >
          <span class="text-ink block truncate font-medium">{{ row.name }}</span>
          <span class="text-ink-muted block">{{ row.place }}</span>
          <span class="text-ink-muted block">{{ row.explanation }}</span>
        </button>
        <button
          v-if="row.clamped.problem === 'clamped'"
          type="button"
          class="border-line text-ink-muted hover:text-ink mt-1 shrink-0 rounded-md border px-2 py-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40"
          :disabled="!row.editable"
          :aria-label="`Keep ${row.name} where it is drawn`"
          title="Store the position it is drawn at"
          @click="keep(row)"
        >
          Keep here
        </button>
      </li>
    </ul>
  </section>
</template>
