import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import TempDimensionChips from '@/components/editor/TempDimensionChips.vue'
import type { DimensionChip } from '@/utils/geometry'

/** Two along-host chips, the left one active and measuring from the reference line. */
const CHIPS: DimensionChip[] = [
  {
    side: 'left',
    distanceIn: 100,
    label: `8'4" · ref`,
    from: { x: 150, y: 3 },
    to: { x: 50, y: 3 },
    active: true,
    faceSide: null,
    anchor: 'reference',
  },
  {
    side: 'right',
    distanceIn: 88.25,
    label: `7'4¼"`,
    from: { x: 151.75, y: 3 },
    to: { x: 240, y: 3 },
    active: false,
    faceSide: 'left',
    anchor: 'near',
  },
]

describe('TempDimensionChips', () => {
  it('draws one labelled dimension per chip', () => {
    const wrapper = mount(TempDimensionChips, { props: { chips: CHIPS, hairline: 0.5 } })

    expect(wrapper.findAll('text').map((text) => text.text())).toEqual([`8'4" · ref`, `7'4¼"`])
  })

  it('cycles a clicked chip, keeping the press from the canvas, only while interactive', async () => {
    const parentPresses: Event[] = []
    const wrapper = mount(TempDimensionChips, {
      props: { chips: CHIPS, hairline: 0.5, interactive: true },
      attachTo: document.body,
    })
    wrapper.element.addEventListener('pointerdown', (event: Event) => parentPresses.push(event))

    await wrapper.findAll('text')[1].trigger('pointerdown')

    expect(wrapper.emitted('cycle')).toEqual([['right']])
    expect(parentPresses).toHaveLength(0)
    wrapper.unmount()
  })

  it('lets presses through to the canvas when not interactive', async () => {
    const wrapper = mount(TempDimensionChips, { props: { chips: CHIPS, hairline: 0.5 } })

    await wrapper.findAll('text')[0].trigger('pointerdown')

    expect(wrapper.emitted('cycle')).toBeUndefined()
  })
})
