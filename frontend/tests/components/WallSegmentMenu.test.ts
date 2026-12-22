import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'

import WallSegmentMenu from '@/components/editor/WallSegmentMenu.vue'
import type { Wall } from '@/types/plan'
import { makeWall } from '../helpers/planFactory'

const THREE_SEGMENTS = [
  { x: 0, y: 0 },
  { x: 120, y: 0 },
  { x: 120, y: 96 },
  { x: 0, y: 96 },
]

let mounted: VueWrapper | null = null

function mountMenu(lockedSegments: number[], segmentIndex = 1): VueWrapper {
  mounted = mount(WallSegmentMenu, {
    props: {
      wall: makeWall({ vertices: THREE_SEGMENTS, locked_segments: lockedSegments }),
      segmentIndex,
      x: 40,
      y: 50,
    },
    attachTo: document.body,
  })
  return mounted
}

function items(): HTMLButtonElement[] {
  return [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
}

function item(label: string): HTMLButtonElement {
  const found = items().find((candidate) => candidate.textContent?.trim() === label)
  if (!found) throw new Error(`no "${label}" item`)
  return found
}

function press(key: string): void {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  )
}

describe('WallSegmentMenu (spec S3b)', () => {
  afterEach(() => {
    mounted?.unmount()
    mounted = null
  })

  it.each([
    ['Lock segment 2', [0], [0, 1]],
    ['Unlock segment 2', [0, 1], [0]],
    ['Lock all', [1], [0, 1, 2]],
    ['Unlock all', [0, 1], []],
  ])('%s updates the wall once and closes', (label, before, after) => {
    const wrapper = mountMenu(before)

    item(label).click()

    const updates = wrapper.emitted<[Wall]>('update-wall') ?? []
    expect(updates.map(([wall]) => wall.locked_segments)).toEqual([after])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('disables what would change nothing', () => {
    mountMenu([])
    expect(item('Unlock all').disabled).toBe(true)
    expect(item('Lock all').disabled).toBe(false)
  })

  it('takes the focus, and arrows move it over the enabled items', () => {
    mountMenu([])
    expect(document.activeElement).toBe(item('Lock segment 2'))

    press('ArrowDown')
    expect(document.activeElement).toBe(item('Lock all'))
    press('ArrowDown')
    expect(document.activeElement).toBe(item('Lock segment 2'))
    press('ArrowUp')
    expect(document.activeElement).toBe(item('Lock all'))
    press('Home')
    expect(document.activeElement).toBe(item('Lock segment 2'))
    press('End')
    expect(document.activeElement).toBe(item('Lock all'))
  })

  it.each(['Escape', 'Tab'])('closes on %s without changing the wall', (key) => {
    const wrapper = mountMenu([])
    press(key)
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('update-wall')).toBeUndefined()
  })

  it('closes on a press outside, not on one inside', () => {
    const wrapper = mountMenu([])
    item('Lock all').dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(wrapper.emitted('close')).toBeUndefined()

    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})
