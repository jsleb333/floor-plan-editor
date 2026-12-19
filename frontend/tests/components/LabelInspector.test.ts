import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import LabelInspector from '@/components/editor/LabelInspector.vue'
import type { Label } from '@/types/plan'

import { makeLabel } from '../helpers/planFactory'

function mountInspector(label: Label = makeLabel()): VueWrapper {
  return mount(LabelInspector, { props: { label } })
}

function emittedLabels(wrapper: VueWrapper): Label[] {
  return (wrapper.emitted('update-label') ?? []).map((args) => args[0] as Label)
}

describe('LabelInspector rotation (spec S7)', () => {
  it('shows the current rotation as the placeholder of the rotation field', () => {
    const wrapper = mountInspector(makeLabel({ rotation_deg: 45 }))

    const input = wrapper.find('input[aria-label="Label rotation in degrees"]')
    expect(input.attributes('placeholder')).toBe('45°')
  })

  it('emits one whole-label update when a typed rotation is committed', async () => {
    const label = makeLabel({ text: 'Hall' })
    const wrapper = mountInspector(label)
    const input = wrapper.find('input[aria-label="Label rotation in degrees"]')

    await input.setValue('30')
    await input.trigger('keydown.enter')
    await input.trigger('blur')

    expect(emittedLabels(wrapper)).toEqual([{ ...label, rotation_deg: 30 }])
  })

  it('refuses a rotation that is not a number and says so', async () => {
    const wrapper = mountInspector()
    const input = wrapper.find('input[aria-label="Label rotation in degrees"]')

    await input.setValue('sideways')
    await input.trigger('blur')

    expect(emittedLabels(wrapper)).toEqual([])
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
  })

  it('sets 0 and 90 degrees from the quick buttons', async () => {
    const label = makeLabel({ rotation_deg: 90 })
    const wrapper = mountInspector(label)
    const buttons = wrapper.find('[aria-label="Label rotation presets"]').findAll('button')

    expect(buttons.map((button) => button.attributes('aria-pressed'))).toEqual(['false', 'true'])
    await buttons[0].trigger('click')

    expect(emittedLabels(wrapper)).toEqual([{ ...label, rotation_deg: 0 }])
  })
})
