import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import DeviceDefaultsPanel from '@/components/editor/DeviceDefaultsPanel.vue'
import InspectorOverviewPanel from '@/components/editor/InspectorOverviewPanel.vue'
import PlanSettingsPanel from '@/components/editor/PlanSettingsPanel.vue'
import { useEditorStore } from '@/stores/editor'
import { useLayersStore } from '@/stores/layers'
import type { Underlay } from '@/types/plan'
import { makeDocument, makeUnderlay } from '../helpers/planFactory'

/** Mounts the Inspector home over a plan carrying `underlay` (null = none imported). */
function mountPanel(underlay: Underlay | null = null): VueWrapper {
  useEditorStore().document = makeDocument({ underlay })
  return mount(InspectorOverviewPanel, {
    props: { planName: 'Basement', planDescription: 'Reno 2026', displayPrecisionIn: 0.25 },
  })
}

describe('InspectorOverviewPanel', () => {
  beforeEach(() => {
    window.localStorage.clear()
    setActivePinia(createPinia())
  })

  it('is the Inspector home: plan settings, whole-plan layers and export (spec §6.1/E7)', () => {
    const wrapper = mountPanel()

    const settings = wrapper.findComponent(PlanSettingsPanel)
    expect(settings.props('planName')).toBe('Basement')
    expect(settings.props('displayPrecisionIn')).toBe(0.25)
    expect(wrapper.findComponent(DeviceDefaultsPanel).exists()).toBe(true)
    for (const label of ['Hide structure', 'Hide devices', 'Hide annotations']) {
      expect(wrapper.find(`[aria-label="${label}"]`).exists()).toBe(true)
    }
    expect(wrapper.find('[aria-label="Export plan"]').exists()).toBe(true)
  })

  it('edits the app preferences, which a plan without its own precision follows', async () => {
    const wrapper = mountPanel()
    await wrapper.setProps({ displayPrecisionIn: null })

    await wrapper.get('select[aria-label="Default display precision"]').setValue('0.5')

    const planSelect = wrapper.get<HTMLSelectElement>('select[aria-label="Display precision"]')
    expect(planSelect.element.selectedOptions[0].textContent).toContain('App preference (1/2")')
    expect(wrapper.emitted('set-display-precision')).toBeUndefined()
  })

  it('keeps the wall thickness presets out — they belong to the Structure home', () => {
    expect(mountPanel().text()).not.toContain('Wall thickness presets')
  })

  it('flips whole-plan layer visibility in the layers store', async () => {
    const wrapper = mountPanel()
    const layers = useLayersStore()

    await wrapper.get('[aria-label="Hide devices"]').trigger('click')

    expect(layers.devicesVisible).toBe(false)
    expect(layers.structureVisible).toBe(true)
    expect(wrapper.get('[aria-label="Show devices"]').attributes('aria-pressed')).toBe('false')
  })

  it('locks and unlocks each whole-plan layer in the layers store (spec E7)', async () => {
    const wrapper = mountPanel()
    const layers = useLayersStore()

    await wrapper.get('[aria-label="Lock structure"]').trigger('click')
    await wrapper.get('[aria-label="Lock devices"]').trigger('click')
    await wrapper.get('[aria-label="Lock annotations"]').trigger('click')
    await wrapper.get('[aria-label="Lock guides"]').trigger('click')

    expect(layers.structureLocked).toBe(true)
    expect(layers.devicesLocked).toBe(true)
    expect(layers.annotationsLocked).toBe(true)
    expect(layers.guidesLocked).toBe(true)
    const unlock = wrapper.get('[aria-label="Unlock structure"]')
    expect(unlock.attributes('aria-pressed')).toBe('true')

    await unlock.trigger('click')
    expect(layers.structureLocked).toBe(false)
  })

  it('offers no underlay row until the plan has one, then drives the document flag', async () => {
    expect(mountPanel().find('[aria-label="Hide underlay"]').exists()).toBe(false)

    const wrapper = mountPanel(makeUnderlay())
    const store = useEditorStore()

    await wrapper.get('[aria-label="Hide underlay"]').trigger('click')

    expect(store.document?.underlay?.visible).toBe(false)
  })

  it('relays the plan settings edits', () => {
    const wrapper = mountPanel()
    const settings = wrapper.findComponent(PlanSettingsPanel)

    settings.vm.$emit('rename', 'Cellar')
    settings.vm.$emit('update-description', 'Reno 2027')
    settings.vm.$emit('set-display-precision', 0.5)

    expect(wrapper.emitted('rename')).toEqual([['Cellar']])
    expect(wrapper.emitted('update-description')).toEqual([['Reno 2027']])
    expect(wrapper.emitted('set-display-precision')).toEqual([[0.5]])
  })

  it('emits export from the export button (spec X4)', async () => {
    const wrapper = mountPanel()

    await wrapper.get('[aria-label="Export plan"]').trigger('click')

    expect(wrapper.emitted('export')).toHaveLength(1)
  })
})
