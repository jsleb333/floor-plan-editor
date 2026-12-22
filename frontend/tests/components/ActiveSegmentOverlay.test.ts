import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import ActiveSegmentOverlay from '@/components/editor/ActiveSegmentOverlay.vue'
import { makeWall } from '../helpers/planFactory'

const CLOSED = makeWall({
  vertices: [
    { x: 0, y: 0 },
    { x: 120, y: 0 },
    { x: 120, y: 96 },
  ],
  closed: true,
})

function mountOverlay(segmentIndex: number, typed: string | null) {
  return mount(ActiveSegmentOverlay, {
    props: { wall: CLOSED, segmentIndex, typed, hairline: 0.5 },
  })
}

describe('ActiveSegmentOverlay (spec S3b)', () => {
  it('marks the segment, the closing one of a loop included', () => {
    const line = mountOverlay(2, null).get('line')
    expect(['x1', 'y1', 'x2', 'y2'].map((name) => line.attributes(name))).toEqual([
      '120',
      '96',
      '0',
      '0',
    ])
  })

  it('shows the typed text only while there is some', () => {
    expect(mountOverlay(0, null).find('text').exists()).toBe(false)
    expect(mountOverlay(0, "12'6").get('text').text()).toContain("12'6")
  })
})
