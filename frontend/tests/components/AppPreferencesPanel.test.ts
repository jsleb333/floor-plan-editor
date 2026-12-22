import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import AppPreferencesPanel from '@/components/editor/AppPreferencesPanel.vue'
import { usePreferencesStore } from '@/stores/preferences'

const PRECISION = 'select[aria-label="Default display precision"]'
const GRID = 'select[aria-label="Grid size"]'

describe('AppPreferencesPanel', () => {
  beforeEach(() => {
    window.localStorage.clear()
    setActivePinia(createPinia())
  })

  it('shows the preferences in force and says they reach every plan', () => {
    const preferences = usePreferencesStore()
    preferences.displayPrecisionIn = 0.25
    preferences.gridSizeIn = 6
    const wrapper = mount(AppPreferencesPanel)

    expect(wrapper.get<HTMLSelectElement>(PRECISION).element.value).toBe('0.25')
    expect(wrapper.get<HTMLSelectElement>(GRID).element.value).toBe('6')
    expect(wrapper.text()).toContain('every plan')
  })

  it('changes them app-wide', async () => {
    const preferences = usePreferencesStore()
    const wrapper = mount(AppPreferencesPanel)

    await wrapper.get(PRECISION).setValue('1')
    await wrapper.get(GRID).setValue('12')

    expect(preferences.displayPrecisionIn).toBe(1)
    expect(preferences.gridSizeIn).toBe(12)
  })

  it('does not offer the app-wide precision to follow itself', () => {
    expect(mount(AppPreferencesPanel).get(PRECISION).text()).not.toContain('App preference')
  })
})
