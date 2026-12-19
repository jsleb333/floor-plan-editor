import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import DimensionInspector from '@/components/editor/DimensionInspector.vue'

import { makeDimension } from '../helpers/planFactory'

describe('DimensionInspector', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('says which ends follow a wall and which are free points (spec S8)', () => {
    const wrapper = mount(DimensionInspector, {
      props: {
        dimension: makeDimension({
          anchor1: { kind: 'face_end', wall_id: 'wall-1', end: 'start', side: 'left' },
        }),
      },
    })

    const ends = wrapper.findAll('[aria-label="Dimension endpoints"] dd')
    expect(ends.map((end) => end.text())).toEqual([
      expect.stringContaining('wall corner'),
      expect.stringContaining('free point'),
    ])
  })
})
