import { describe, expect, it, vi } from 'vitest'
import { computed, ref, shallowRef, watch } from 'vue'

import { useControlLinkHover } from '@/composables/useControlLinkHover'
import type { ControlLink, Device, Point } from '@/types/plan'
import { makeControlLink, makeDevice } from '../helpers/planFactory'

const LIGHT_AT: Point = { x: 100, y: 100 }

function lightAt(id: string, position: Point): Device {
  return makeDevice({ id, type: 'ceiling_light', attachment: null, position })
}

function setup(
  options: {
    links?: ControlLink[]
    devices?: Device[]
    glyphScale?: number
    active?: boolean
  } = {},
) {
  const cursor = shallowRef<Point | null>(null)
  const active = ref(options.active ?? true)
  const readDevices = vi.fn(() => options.devices ?? [lightAt('light', LIGHT_AT)])
  const hoveredId = useControlLinkHover({
    cursor,
    active,
    controlLinks: ref(options.links ?? [makeControlLink({ target_id: 'light' })]),
    devices: computed(readDevices),
    walls: ref([]),
    deviceGlyphScale: ref(options.glyphScale ?? 1),
  })
  return { cursor, active, readDevices, hoveredId }
}

describe('useControlLinkHover', () => {
  it('names the linked device under the cursor, and nothing elsewhere', () => {
    const { cursor, hoveredId } = setup()
    expect(hoveredId.value).toBeNull()
    cursor.value = LIGHT_AT
    expect(hoveredId.value).toBe('light')
    cursor.value = { x: 400, y: 400 }
    expect(hoveredId.value).toBeNull()
  })

  it('hits a device at the scale it is drawn at (spec D4)', () => {
    const cursorAt = { x: LIGHT_AT.x + 10, y: LIGHT_AT.y }
    const small = setup({ glyphScale: 0.5 })
    const large = setup({ glyphScale: 2 })
    small.cursor.value = cursorAt
    large.cursor.value = cursorAt
    expect(small.hoveredId.value).toBeNull()
    expect(large.hoveredId.value).toBe('light')
  })

  it('names nothing when an unlinked device covers the linked one, as a click would hit it', () => {
    const { cursor, hoveredId } = setup({
      devices: [lightAt('light', LIGHT_AT), lightAt('cover', LIGHT_AT)],
    })
    cursor.value = LIGHT_AT
    expect(hoveredId.value).toBeNull()
  })

  it('names nothing while inactive', () => {
    const { cursor, active, hoveredId } = setup({ active: false })
    cursor.value = LIGHT_AT
    expect(hoveredId.value).toBeNull()
    active.value = true
    expect(hoveredId.value).toBe('light')
  })

  it('never looks at the devices of a plan without control links (spec E5)', () => {
    const { cursor, readDevices, hoveredId } = setup({ links: [] })
    cursor.value = LIGHT_AT
    expect(hoveredId.value).toBeNull()
    expect(readDevices).not.toHaveBeenCalled()
  })

  it('notifies on entering and leaving a device, not on moves within it (spec E5)', () => {
    const { cursor, hoveredId } = setup()
    const changes: (string | null)[] = []
    watch(hoveredId, (id) => changes.push(id), { flush: 'sync' })
    for (const dx of [0, 1, 2, 3]) cursor.value = { x: LIGHT_AT.x + dx, y: LIGHT_AT.y }
    cursor.value = null
    expect(changes).toEqual(['light', null])
  })
})
