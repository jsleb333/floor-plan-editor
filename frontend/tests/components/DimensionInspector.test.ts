import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h, ref } from 'vue'

import DimensionInspector from '@/components/editor/DimensionInspector.vue'
import type { Dimension, DimensionAnchor } from '@/types/plan'
import { resolveDimension } from '@/utils/geometry'

import { makeDimension, makeWall } from '../helpers/planFactory'

/** The default wall: 10' along +x from the origin. */
const WALLS = [makeWall({ thickness_in: 4 })]
const ON_CORNER: DimensionAnchor = {
  kind: 'face_end',
  wall_id: 'wall-1',
  end: 'start',
  side: 'left',
}

function onSegment(t: number): DimensionAnchor {
  return { kind: 'segment', wall_id: 'wall-1', segment_index: 0, t, side: null }
}

/** The inspector in a parent that stores each update, as the editor page does. */
function mountInspector(initial: Partial<Dimension> = {}) {
  const dimension = ref(resolveDimension(makeDimension(initial), WALLS))
  const updates: Dimension[] = []
  const wrapper = mount(
    defineComponent(
      () => () =>
        h(DimensionInspector, {
          dimension: dimension.value,
          walls: WALLS,
          onUpdateDimension: (updated: Dimension) => {
            updates.push(updated)
            dimension.value = resolveDimension(updated, WALLS)
          },
        }),
    ),
    { attachTo: document.body },
  )
  const group = (end: 'P1' | 'P2') => wrapper.get(`[role="group"][aria-label="Endpoint ${end}"]`)
  const field = (label: string) => wrapper.get<HTMLInputElement>(`input[aria-label^="${label}"]`)
  const hasField = (label: string) => wrapper.find(`input[aria-label^="${label}"]`).exists()
  async function type(label: string, value: string): Promise<void> {
    await field(label).setValue(value)
    await field(label).trigger('keydown', { key: 'Enter' })
  }
  return { wrapper, dimension, updates, group, field, hasField, type }
}

describe('DimensionInspector', () => {
  enableAutoUnmount(afterEach)

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('says which ends follow a wall and which are free points (spec S8)', () => {
    const { group } = mountInspector({ anchor1: ON_CORNER })

    expect(group('P1').text()).toContain('on a wall corner')
    expect(group('P2').text()).toContain('free point')
  })

  it('shows an end on the corner of a bend like any wall corner, and releases it (spec S8)', async () => {
    const { group, updates } = mountInspector({
      anchor1: {
        kind: 'face_corner',
        wall_id: 'wall-1',
        vertex_index: 1,
        side: 'left',
        bevel_end: 'arriving',
      },
    })
    expect(group('P1').text()).toContain('on a wall corner')

    await group('P1').get('button').trigger('click')

    expect(updates).toEqual([makeDimension()])
  })

  describe('free end', () => {
    it('moves to the typed coordinate, in one update that keeps the rest', async () => {
      const { updates, type, field } = mountInspector()

      await type('P2 X', "12'6")
      await type('P2 Y', "-1'0")

      expect(updates).toEqual([
        makeDimension({ p2: { x: 150, y: 0 } }),
        makeDimension({ p2: { x: 150, y: -12 } }),
      ])
      expect(field('P2 Y').element.value).toBe('')
      expect(field('P2 Y').element.placeholder).toBe('-1\'0"')
    })

    it('applies on blur too, once', async () => {
      const { updates, field, type } = mountInspector()

      await field('P1 Y').setValue('24')
      await field('P1 Y').trigger('blur')
      await type('P1 X', '6')
      await field('P1 X').trigger('blur')

      expect(updates.map((updated) => updated.p1)).toEqual([
        { x: 0, y: 24 },
        { x: 6, y: 24 },
      ])
    })

    it('records no update for the coordinate it already has', async () => {
      const { updates, type } = mountInspector()

      await type('P2 X', "10'0")

      expect(updates).toEqual([])
    })

    it('flags text that is not a length and keeps it for correction', async () => {
      const { wrapper, updates, type, field } = mountInspector()

      await type('P2 X', 'abc')

      expect(updates).toEqual([])
      expect(field('P2 X').element.value).toBe('abc')
      expect(field('P2 X').attributes('aria-invalid')).toBe('true')
      expect(field('P2 Y').attributes('aria-invalid')).toBe('false')
      expect(wrapper.get('[role="alert"]').text()).toContain('Enter a length')
    })

    it('refuses to land on the other end, then takes both coordinates together', async () => {
      const { wrapper, updates, type } = mountInspector()

      await type('P2 X', '0')
      expect(updates).toEqual([])
      expect(wrapper.get('[role="alert"]').text()).toContain('same point')

      await type('P2 Y', '36')
      expect(updates.map((updated) => updated.p2)).toEqual([{ x: 0, y: 36 }])
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    })
  })

  describe('anchored end', () => {
    it('offers no coordinates until released, then stays where it stood', async () => {
      const { updates, group, field, hasField } = mountInspector({
        p1: { x: 0, y: -2 },
        anchor1: ON_CORNER,
      })
      expect(hasField('P1 X')).toBe(false)

      await group('P1').get('button').trigger('click')

      expect(updates).toEqual([makeDimension({ p1: { x: 0, y: -2 }, anchor1: null })])
      expect(field('P1 Y').element.placeholder).toBe('-2"')
      expect(group('P1').find('button').exists()).toBe(false)
      expect(document.activeElement).toBe(group('P1').element)
    })

    it('offers a distance only to an end anchored along a segment', () => {
      const { hasField } = mountInspector({ anchor1: ON_CORNER, anchor2: onSegment(90) })

      expect(hasField('P1 distance')).toBe(false)
      expect(hasField('P2 distance')).toBe(true)
    })

    it('slides along its segment to the typed distance, still anchored', async () => {
      const { updates, type, field } = mountInspector({ anchor2: onSegment(90) })

      await type('P2 distance', "4'0")

      expect(updates).toEqual([makeDimension({ p2: { x: 48, y: 0 }, anchor2: onSegment(48) })])
      expect(field('P2 distance').element.placeholder).toBe('4\'0"')
    })

    it('refuses a distance off the segment and says how long it is', async () => {
      const { wrapper, updates, type, field } = mountInspector({ anchor2: onSegment(90) })

      await type('P2 distance', "11'0")

      expect(updates).toEqual([])
      expect(field('P2 distance').element.value).toBe("11'0")
      expect(wrapper.get('[role="alert"]').text()).toContain('10\'0"')
    })

    it('stores the position of a clamped end when it is typed back', async () => {
      const { updates, type, field } = mountInspector({ anchor2: onSegment(500) })
      expect(field('P2 distance').element.placeholder).toBe('10\'0"')

      await type('P2 distance', '120')

      expect(updates.map((updated) => updated.anchor2)).toEqual([onSegment(120)])
    })
  })

  it('keeps focus and a half-typed value while the dimension is redrawn', async () => {
    const { wrapper, dimension, field } = mountInspector()
    field('P2 X').element.focus()
    await field('P2 X').setValue("3'")

    dimension.value = { ...dimension.value, p1: { x: 5, y: 5 } }
    await wrapper.vm.$nextTick()

    expect(document.activeElement).toBe(field('P2 X').element)
    expect(field('P2 X').element.value).toBe("3'")
  })

  it('drops typed values and errors when another dimension is selected', async () => {
    const { wrapper, dimension, field, type } = mountInspector()
    await type('P2 X', 'abc')

    dimension.value = makeDimension({ id: 'dimension-2' })
    await wrapper.vm.$nextTick()

    expect(field('P2 X').element.value).toBe('')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })
})
