import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import LabelsLayer from '@/components/editor/LabelsLayer.vue'
import { useEditorStore } from '@/stores/editor'
import { labelFontSizeIn } from '@/utils/geometry'

import { makeDocument, makeLabel } from '../helpers/planFactory'

describe('LabelsLayer', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('draws a rotated label at any size, turned about its anchor (spec S7)', () => {
    const store = useEditorStore()
    store.document = makeDocument({
      labels: [makeLabel({ position: { x: 30, y: 40 }, size_in: 37.5, rotation_deg: 30 })],
    })

    const wrapper = mount(LabelsLayer, { props: { hairline: 1 } })

    const text = wrapper.find('text')
    expect(Number(text.attributes('font-size'))).toBeCloseTo(labelFontSizeIn(37.5), 10)
    expect(text.element.parentElement?.getAttribute('transform')).toBe('rotate(30 30 40)')
  })
})
