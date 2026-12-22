import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import PlanSettingsPanel from '@/components/editor/PlanSettingsPanel.vue'

function baseProps() {
  return {
    planName: 'Basement',
    planDescription: 'Reno 2026',
    displayPrecisionIn: null,
    appPrecisionIn: 0.25,
  }
}

describe('PlanSettingsPanel', () => {
  it('renders the plan name, description and current settings', () => {
    const wrapper = mount(PlanSettingsPanel, { props: baseProps() })

    expect(wrapper.text()).toContain('Basement')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('Reno 2026')
    // A null override follows the app preference, whose value it names (spec §5.9).
    const selected = wrapper.get<HTMLSelectElement>('select').element.selectedOptions[0]
    expect(selected.textContent).toContain('App preference (1/4")')
  })

  it('renames like the top bar: click, edit, Enter commits, unchanged/empty is dropped', async () => {
    const wrapper = mount(PlanSettingsPanel, { props: baseProps() })
    await wrapper.get('button[aria-label="Rename plan"]').trigger('click')
    const input = wrapper.get('input[aria-label="Plan name"]')
    await input.setValue('  Cellar ')
    await input.trigger('keydown.enter')

    expect(wrapper.emitted('rename')).toEqual([['Cellar']])

    await wrapper.get('button[aria-label="Rename plan"]').trigger('click')
    const again = wrapper.get('input[aria-label="Plan name"]')
    await again.setValue('   ')
    await again.trigger('blur')
    expect(wrapper.emitted('rename')).toHaveLength(1)
  })

  it('escape cancels the rename without emitting', async () => {
    const wrapper = mount(PlanSettingsPanel, { props: baseProps() })
    await wrapper.get('button[aria-label="Rename plan"]').trigger('click')
    const input = wrapper.get('input[aria-label="Plan name"]')
    await input.setValue('Cellar')
    await input.trigger('keydown.esc')

    expect(wrapper.emitted('rename')).toBeUndefined()
    expect(wrapper.find('button[aria-label="Rename plan"]').exists()).toBe(true)
  })

  it('emits the trimmed description on blur only when it changed', async () => {
    const wrapper = mount(PlanSettingsPanel, { props: baseProps() })
    const textarea = wrapper.get('textarea')

    await textarea.trigger('blur')
    expect(wrapper.emitted('update-description')).toBeUndefined()

    await textarea.setValue('  New description ')
    await textarea.trigger('blur')
    expect(wrapper.emitted('update-description')).toEqual([['New description']])
  })

  it('leaves the wall thickness presets to the Structure overview (spec §6.1)', () => {
    const wrapper = mount(PlanSettingsPanel, { props: baseProps() })

    expect(wrapper.find('input[aria-label="Thickness preset 1"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Wall thickness presets')
  })

  it('emits the picked display precision as a number', async () => {
    const wrapper = mount(PlanSettingsPanel, { props: baseProps() })
    await wrapper.get('select').setValue('0.5')

    expect(wrapper.emitted('set-display-precision')).toEqual([[0.5]])
  })

  it('returns an overridden plan to the app preference', async () => {
    const wrapper = mount(PlanSettingsPanel, { props: { ...baseProps(), displayPrecisionIn: 0.5 } })
    const select = wrapper.get<HTMLSelectElement>('select')
    expect(select.element.value).toBe('0.5')

    await select.setValue('')

    expect(wrapper.emitted('set-display-precision')).toEqual([[null]])
  })
})
