<script setup lang="ts">
import { computed } from 'vue'

import { add, lerp, normalize, perpendicular, scale, sub } from '@/utils/geometry'
import type { DimensionChip } from '@/utils/geometry'

const CHIP_FONT_PX = 11
const CHIP_OFFSET_PX = 8
const TICK_HALF_PX = 4

const props = defineProps<{
  chips: readonly DimensionChip[]
  /** World-unit stroke width rendering as ~1px on screen. */
  hairline: number
  /**
   * Whether a chip label can be clicked to cycle its anchor (spec S2a): only
   * while the measured point holds still, or the label would run from the cursor.
   */
  interactive?: boolean
}>()

const emit = defineEmits<{
  cycle: [side: 'left' | 'right']
}>()

/**
 * Chip colouring (specs S1a/S2a): face-anchored chips reuse the wall face
 * tints so "which face am I measuring to" reads at a glance; chips with no
 * face identity (a reference line, a device) keep the accent.
 */
const CHIP_CLASSES: Record<
  'left' | 'right' | 'none',
  { activeStroke: string; idleStroke: string; activeText: string }
> = {
  left: {
    activeStroke: 'stroke-face-left',
    idleStroke: 'stroke-face-left/60',
    activeText: 'fill-face-left font-semibold',
  },
  right: {
    activeStroke: 'stroke-face-right',
    idleStroke: 'stroke-face-right/60',
    activeText: 'fill-face-right font-semibold',
  },
  none: {
    activeStroke: 'stroke-accent-strong',
    idleStroke: 'stroke-accent/60',
    activeText: 'fill-accent-strong font-semibold',
  },
}

interface ChipView {
  side: 'left' | 'right'
  active: boolean
  label: string
  from: { x: number; y: number }
  to: { x: number; y: number }
  labelAt: { x: number; y: number }
  strokeClass: string
  textClass: string
  cyclable: boolean
}

const chipViews = computed<ChipView[]>(() =>
  props.chips.map((chip) => {
    const mid = lerp(chip.from, chip.to, 0.5)
    const away = perpendicular(normalize(sub(chip.to, chip.from)))
    const classes = CHIP_CLASSES[chip.faceSide ?? 'none']
    const cyclable = props.interactive === true && chip.anchor !== null
    return {
      side: chip.side,
      active: chip.active,
      label: chip.label,
      from: chip.from,
      to: chip.to,
      labelAt: add(mid, scale(away, CHIP_OFFSET_PX * props.hairline)),
      strokeClass: chip.active ? classes.activeStroke : classes.idleStroke,
      textClass: [
        chip.active ? classes.activeText : 'fill-ink-muted',
        cyclable ? 'cursor-pointer underline' : 'pointer-events-none',
      ].join(' '),
      cyclable,
    }
  }),
)

function tickPoints(chip: ChipView, end: 'from' | 'to'): string {
  const across = perpendicular(normalize(sub(chip.to, chip.from)))
  const at = chip[end]
  const a = add(at, scale(across, TICK_HALF_PX * props.hairline))
  const b = add(at, scale(across, -TICK_HALF_PX * props.hairline))
  return `${a.x},${a.y} ${b.x},${b.y}`
}

function handlePress(chip: ChipView, event: PointerEvent): void {
  if (!chip.cyclable) return
  // The press belongs to the chip, not to the canvas tool underneath it.
  event.stopPropagation()
  emit('cycle', chip.side)
}
</script>

<template>
  <g aria-label="Temporary dimensions">
    <g v-for="chip in chipViews" :key="chip.side" aria-label="Temporary dimension">
      <line
        :x1="chip.from.x"
        :y1="chip.from.y"
        :x2="chip.to.x"
        :y2="chip.to.y"
        :class="chip.strokeClass"
        :stroke-width="(chip.active ? 1.5 : 1) * hairline"
        pointer-events="none"
      />
      <polyline
        :points="tickPoints(chip, 'from')"
        fill="none"
        :class="chip.strokeClass"
        :stroke-width="hairline"
        pointer-events="none"
      />
      <polyline
        :points="tickPoints(chip, 'to')"
        fill="none"
        :class="chip.strokeClass"
        :stroke-width="hairline"
        pointer-events="none"
      />
      <text
        :x="chip.labelAt.x"
        :y="chip.labelAt.y"
        :font-size="CHIP_FONT_PX * hairline"
        text-anchor="middle"
        paint-order="stroke"
        :stroke-width="3 * hairline"
        class="stroke-surface select-none"
        :class="chip.textClass"
        :role="chip.cyclable ? 'button' : undefined"
        @pointerdown="handlePress(chip, $event)"
      >
        <title v-if="chip.cyclable">
          Click to measure from the near face, reference line or far face
        </title>
        {{ chip.label }}
      </text>
    </g>
  </g>
</template>
