import { mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import WallInspector from '@/components/editor/WallInspector.vue'
import type { SegmentEditRefusal } from '@/engine/wallSegments'
import type { Wall } from '@/types/plan'
import { EXTERIOR_WALL_COLOR } from '@/utils/wallColors'
import { makeWall } from '../helpers/planFactory'

function mountInspector(
  wall: Wall = makeWall(),
  split: { splitArmed: boolean; splitRefusal: string | null } = {
    splitArmed: false,
    splitRefusal: null,
  },
): VueWrapper {
  return mount(WallInspector, {
    props: { wall, thicknessPresetsIn: [12, 4.5, 3.5], segmentRefusal: null, ...split },
  })
}

function buttonByText(wrapper: VueWrapper, text: string): DOMWrapper<Element> {
  const button = wrapper.findAll('button').find((candidate) => candidate.text() === text)
  if (!button) throw new Error(`button "${text}" not found`)
  return button
}

function lastEmitted<T>(wrapper: VueWrapper, event: string): T {
  const emissions = wrapper.emitted(event)
  if (!emissions || emissions.length === 0) throw new Error(`no "${event}" emitted`)
  return emissions[emissions.length - 1][0] as T
}

describe('WallInspector reference side (spec S1a)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('picking a side emits ONE update-wall with only the reference changed', async () => {
    const wall = makeWall()
    const wrapper = mountInspector(wall)

    await buttonByText(wrapper, 'Left face').trigger('click')

    expect(wrapper.emitted('update-wall')).toHaveLength(1)
    const updated = lastEmitted<Wall>(wrapper, 'update-wall')
    expect(updated.reference).toBe('left')
    expect(updated.vertices).toEqual(wall.vertices)
    expect(updated.thickness_in).toBe(wall.thickness_in)
    expect(updated.locked_segments).toEqual(wall.locked_segments)
  })

  it('re-picking the current side emits nothing', async () => {
    const wrapper = mountInspector(makeWall())

    await buttonByText(wrapper, 'Center').trigger('click')

    expect(wrapper.emitted('update-wall')).toBeUndefined()
  })

  it('hovering another side previews the would-be wall; mouse-out releases it', async () => {
    const wrapper = mountInspector(makeWall())

    await buttonByText(wrapper, 'Right face').trigger('mouseenter')
    expect(lastEmitted<Wall>(wrapper, 'preview-wall').reference).toBe('right')

    await wrapper.get('[aria-label="Reference side"]').trigger('mouseleave')
    expect(lastEmitted<Wall | null>(wrapper, 'preview-wall')).toBeNull()
  })

  it('hovering the current side previews nothing', async () => {
    const wrapper = mountInspector(makeWall())

    await buttonByText(wrapper, 'Center').trigger('mouseenter')

    expect(wrapper.emitted('preview-wall')).toBeUndefined()
  })

  it('committing a hovered side clears the preview before the update', async () => {
    const wrapper = mountInspector(makeWall())
    const button = buttonByText(wrapper, 'Left face')

    await button.trigger('mouseenter')
    await button.trigger('click')

    expect(lastEmitted<Wall | null>(wrapper, 'preview-wall')).toBeNull()
    expect(lastEmitted<Wall>(wrapper, 'update-wall').reference).toBe('left')
  })

  it('swap sides mirrors left to right as one undoable update', async () => {
    const wrapper = mountInspector(makeWall({ reference: 'left' }))

    await buttonByText(wrapper, 'Swap sides').trigger('click')

    expect(wrapper.emitted('update-wall')).toHaveLength(1)
    expect(lastEmitted<Wall>(wrapper, 'update-wall').reference).toBe('right')
  })

  it('swap sides mirrors right to left', async () => {
    const wrapper = mountInspector(makeWall({ reference: 'right' }))

    await buttonByText(wrapper, 'Swap sides').trigger('click')

    expect(lastEmitted<Wall>(wrapper, 'update-wall').reference).toBe('left')
  })

  it('swap sides is disabled for a centred reference — nothing to swap', () => {
    const wrapper = mountInspector(makeWall({ reference: 'center' }))

    expect(buttonByText(wrapper, 'Swap sides').attributes('disabled')).toBeDefined()
  })

  it('hovering swap previews the mirrored wall and mouse-out releases it', async () => {
    const wrapper = mountInspector(makeWall({ reference: 'right' }))
    const button = buttonByText(wrapper, 'Swap sides')

    await button.trigger('mouseenter')
    expect(lastEmitted<Wall>(wrapper, 'preview-wall').reference).toBe('left')

    await button.trigger('mouseleave')
    expect(lastEmitted<Wall | null>(wrapper, 'preview-wall')).toBeNull()
  })

  it('releases a live preview when the wall is replaced from outside (undo, edits)', async () => {
    const wall = makeWall({ reference: 'left' })
    const wrapper = mountInspector(wall)

    await buttonByText(wrapper, 'Swap sides').trigger('mouseenter')
    expect(lastEmitted<Wall>(wrapper, 'preview-wall').reference).toBe('right')

    await wrapper.setProps({ wall: { ...wall, reference: 'right' } })
    expect(lastEmitted<Wall | null>(wrapper, 'preview-wall')).toBeNull()
  })

  it('releases a live preview when the inspector unmounts', async () => {
    const wrapper = mountInspector(makeWall({ reference: 'left' }))

    await buttonByText(wrapper, 'Swap sides').trigger('mouseenter')
    wrapper.unmount()

    expect(lastEmitted<Wall | null>(wrapper, 'preview-wall')).toBeNull()
  })
})

describe('WallInspector colour (spec S1f)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('picking a swatch emits ONE update-wall with only the colour changed', async () => {
    const wall = makeWall()
    const wrapper = mountInspector(wall)

    await wrapper.get(`button[aria-label="Wall colour ${EXTERIOR_WALL_COLOR}"]`).trigger('click')

    expect(wrapper.emitted('update-wall')).toHaveLength(1)
    const updated = lastEmitted<Wall>(wrapper, 'update-wall')
    expect(updated.color).toBe(EXTERIOR_WALL_COLOR)
    expect(updated.thickness_in).toBe(wall.thickness_in)
    expect(updated.vertices).toEqual(wall.vertices)
  })

  it('"Default" hands the wall back to its role colour', async () => {
    const wrapper = mountInspector(makeWall({ color: '#b91c1c' }))

    await buttonByText(wrapper, 'Default').trigger('click')

    expect(lastEmitted<Wall>(wrapper, 'update-wall').color).toBeNull()
  })

  it('re-picking the colour the wall already carries emits nothing', async () => {
    const wrapper = mountInspector(makeWall())

    await buttonByText(wrapper, 'Default').trigger('click')

    expect(wrapper.emitted('update-wall')).toBeUndefined()
  })

  it('names the role whose default the wall follows, per its thickness', () => {
    expect(mountInspector(makeWall()).get('[aria-label="Wall colour"]').text()).toContain('Default')
    expect(mountInspector(makeWall({ thickness_in: 12 })).text()).toContain('exterior')
    expect(mountInspector(makeWall()).text()).toContain('interior')
  })
})

describe('WallInspector segment lengths and locks (spec S3b)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  async function typeLength(wrapper: VueWrapper, segment: number, text: string): Promise<void> {
    const input = wrapper.get<HTMLInputElement>(`[aria-label="Exact length of segment ${segment}"]`)
    await input.setValue(text)
    await input.trigger('keydown', { key: 'Enter' })
  }

  it('applies a typed length as one update, clears the field and retires a past refusal', async () => {
    const wrapper = mountInspector(makeWall())

    await typeLength(wrapper, 1, "12'6")

    expect(wrapper.emitted('update-wall')).toHaveLength(1)
    expect(lastEmitted<Wall>(wrapper, 'update-wall').vertices[1]).toEqual({ x: 150, y: 0 })
    expect(lastEmitted(wrapper, 'segment-refusal')).toBeNull()
    expect(
      wrapper.get<HTMLInputElement>('[aria-label="Exact length of segment 1"]').element.value,
    ).toBe('')
  })

  it('reports a blocked length instead of changing the wall, and shows the refusal given back', async () => {
    const wrapper = mountInspector(
      makeWall({
        vertices: [
          { x: 0, y: 0 },
          { x: 120, y: 0 },
          { x: 120, y: 96 },
          { x: 0, y: 96 },
        ],
        locked_segments: [0, 2],
      }),
    )

    await typeLength(wrapper, 2, '50')

    expect(wrapper.emitted('update-wall')).toBeUndefined()
    const refusal = lastEmitted<SegmentEditRefusal>(wrapper, 'segment-refusal')
    expect(refusal.blockingSegments).toEqual([0, 2])

    await wrapper.setProps({ segmentRefusal: refusal })
    expect(wrapper.get('[role="alert"]').text()).toBe('Blocked by locked segments 1, 3.')
  })

  it('toggles one padlock, or all of them', async () => {
    const wrapper = mountInspector(makeWall())
    await wrapper.get('[aria-label="Lock segment 1"]').trigger('click')
    expect(lastEmitted<Wall>(wrapper, 'update-wall').locked_segments).toEqual([0])

    await wrapper.setProps({ wall: makeWall({ locked_segments: [0] }) })
    await buttonByText(wrapper, 'Unlock all').trigger('click')
    expect(lastEmitted<Wall>(wrapper, 'update-wall').locked_segments).toEqual([])
  })
})

describe('WallInspector split (spec S3)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  const lWall = makeWall({
    vertices: [
      { x: 0, y: 0 },
      { x: 120, y: 0 },
      { x: 120, y: 96 },
      { x: 0, y: 96 },
    ],
  })

  it('offers each interior vertex, previewing it while hovered and splitting there on click', async () => {
    const wrapper = mountInspector(lWall)
    const chips = wrapper.get('[aria-label="Split at vertex"]').findAll('button')
    expect(chips.map((chip) => chip.text())).toEqual(['2', '3'])

    await chips[1].trigger('mouseenter')
    expect(lastEmitted<number>(wrapper, 'preview-split-vertex')).toBe(2)
    await chips[1].trigger('click')

    expect(wrapper.emitted('split-at-vertex')).toEqual([[2]])
    expect(lastEmitted<number | null>(wrapper, 'preview-split-vertex')).toBeNull()
  })

  it('says a closed wall opens, and offers every vertex', () => {
    const wrapper = mountInspector({ ...lWall, closed: true })

    expect(wrapper.text()).toContain('A closed wall opens where it is split.')
    const chips = wrapper.get('[aria-label="Split at vertex"]').findAll('button')
    expect(chips.map((chip) => chip.text())).toEqual(['1', '2', '3', '4'])
  })

  it('arms picking a point on the canvas, and shows why the point under the cursor is refused', async () => {
    const idle = mountInspector(lWall)
    await buttonByText(idle, 'Pick a point on the wallK').trigger('click')
    expect(idle.emitted('arm-split')).toHaveLength(1)

    const armed = mountInspector(lWall, {
      splitArmed: true,
      splitRefusal: 'The cut goes through a door.',
    })
    expect(armed.text()).toContain('Click the wall where it splits')
    expect(armed.get('[role="status"]').text()).toBe('The cut goes through a door.')
  })
})
