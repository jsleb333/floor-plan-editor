import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import DimensionsLayer from '@/components/editor/DimensionsLayer.vue'
import { useEditorStore } from '@/stores/editor'

import { makeDimension, makeDocument, makeWall } from '../helpers/planFactory'

describe('DimensionsLayer', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('draws an anchored end where its wall is now, with the live distance (spec S8)', () => {
    const store = useEditorStore()
    store.document = makeDocument({
      walls: [
        makeWall({
          vertices: [
            { x: 0, y: 0 },
            { x: 180, y: 0 },
          ],
        }),
      ],
      dimensions: [
        makeDimension({
          offset_in: 0,
          anchor2: { kind: 'vertex', wall_id: 'wall-1', vertex_index: 1 },
        }),
      ],
    })

    const wrapper = mount(DimensionsLayer, { props: { hairline: 1 } })

    const lines = wrapper.findAll('line').map((line) => line.attributes())
    expect(lines).toContainEqual(expect.objectContaining({ x1: '0', x2: '180', y1: '0', y2: '0' }))
    expect(wrapper.text()).toContain(`15'0"`)
  })
})
