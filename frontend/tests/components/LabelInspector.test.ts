import { mount } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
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

describe('LabelInspector size (spec S7)', () => {
  function sizeField(wrapper: VueWrapper): DOMWrapper<HTMLInputElement> {
    return wrapper.find<HTMLInputElement>('input[aria-label="Custom label size in inches"]')
  }

  function pressedPresets(wrapper: VueWrapper): string[] {
    return wrapper
      .find('[aria-label="Label size presets"]')
      .findAll('[aria-pressed="true"]')
      .map((button) => button.text())
  }

  it('presses the matching preset and leaves the custom field empty', () => {
    const wrapper = mountInspector(makeLabel({ size_in: 12 }))

    expect(pressedPresets(wrapper)).toEqual(['12"'])
    expect(sizeField(wrapper).element.value).toBe('')
  })

  it.each([
    [10, '10"'],
    [4.5, '4 1/2"'],
    [7.3, '7.3"'],
  ])('shows a %d inch size in the custom field, with no preset pressed', (size, text) => {
    const wrapper = mountInspector(makeLabel({ size_in: size }))

    expect(pressedPresets(wrapper)).toEqual([])
    expect(sizeField(wrapper).element.value).toBe(text)
  })

  it('emits one whole-label update when a typed size is committed', async () => {
    const label = makeLabel({ text: 'Hall' })
    const wrapper = mountInspector(label)

    await sizeField(wrapper).setValue('10 1/2')
    await sizeField(wrapper).trigger('keydown.enter')
    await wrapper.setProps({ label: { ...label, size_in: 10.5 } })
    await sizeField(wrapper).trigger('blur')

    expect(emittedLabels(wrapper)).toEqual([{ ...label, size_in: 10.5 }])
    expect(sizeField(wrapper).element.value).toBe('10 1/2"')
  })

  it('emits nothing when the size does not change', async () => {
    const wrapper = mountInspector(makeLabel({ size_in: 8 }))

    await sizeField(wrapper).setValue('8')
    await sizeField(wrapper).trigger('blur')
    await wrapper.find('[aria-label="Label size presets"]').findAll('button')[1].trigger('click')

    expect(emittedLabels(wrapper)).toEqual([])
    expect(sizeField(wrapper).element.value).toBe('')
  })

  it('keeps an exact size untouched when its field is only visited', async () => {
    const wrapper = mountInspector(makeLabel({ size_in: 100 / 3 }))

    await sizeField(wrapper).trigger('blur')

    expect(emittedLabels(wrapper)).toEqual([])
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it.each(['huge', '0', '-6', '500'])('refuses "%s" and says why', async (text) => {
    const wrapper = mountInspector()

    await sizeField(wrapper).setValue(text)
    await sizeField(wrapper).trigger('blur')

    expect(emittedLabels(wrapper)).toEqual([])
    expect(wrapper.find('[role="alert"]').text()).toContain('size')
    expect(sizeField(wrapper).attributes('aria-invalid')).toBe('true')
  })

  it('drops the draft and its error when another label is selected', async () => {
    const wrapper = mountInspector()
    await sizeField(wrapper).setValue('huge')
    await sizeField(wrapper).trigger('blur')

    await wrapper.setProps({ label: makeLabel({ id: 'label-2' }) })

    expect(sizeField(wrapper).element.value).toBe('')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('follows a size changed elsewhere, such as by undo', async () => {
    const wrapper = mountInspector(makeLabel({ size_in: 10 }))

    await wrapper.setProps({ label: makeLabel({ size_in: 6 }) })

    expect(sizeField(wrapper).element.value).toBe('')
    expect(pressedPresets(wrapper)).toEqual(['6"'])
  })
})
