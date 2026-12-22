import { computed } from 'vue'
import type { ComputedRef, Ref } from 'vue'

import type { ControlLink, Device, Point, Wall } from '@/types/plan'
import { deviceAtPoint } from '@/utils/hitTest'

export interface UseControlLinkHoverOptions {
  /** Cursor in world coordinates, or `null` off the canvas. */
  cursor: Ref<Point | null>
  /** Whether hovering counts right now: a tool that picks devices, and no drag in flight. */
  active: Ref<boolean>
  controlLinks: Ref<readonly ControlLink[]>
  /** The devices drawn on the canvas, in render order; leave hidden ones out. */
  devices: Ref<readonly Device[]>
  walls: Ref<readonly Wall[]>
  /** Scale the pictograms are drawn at (spec D4), so hovering hits what a click hits. */
  deviceGlyphScale: Ref<number>
}

/**
 * The control-linked device under the cursor, whose arcs then show (spec D6).
 *
 * The result is an id, so it only notifies when the cursor enters or leaves a
 * linked device, and a plan without control links is never hit-tested: both
 * keep cursor moves within the frame budget (spec E5).
 *
 * @returns The hovered device's id, or `null` when it is on no control link.
 */
export function useControlLinkHover(
  options: UseControlLinkHoverOptions,
): ComputedRef<string | null> {
  const { cursor, active, controlLinks, devices, walls, deviceGlyphScale } = options

  const linkedDeviceIds = computed<ReadonlySet<string>>(
    () => new Set(controlLinks.value.flatMap((link) => [link.switch_id, link.target_id])),
  )

  return computed<string | null>(() => {
    if (!active.value || linkedDeviceIds.value.size === 0 || !cursor.value) return null
    const hit = deviceAtPoint(cursor.value, devices.value, walls.value, deviceGlyphScale.value)
    return hit && linkedDeviceIds.value.has(hit.id) ? hit.id : null
  })
}
