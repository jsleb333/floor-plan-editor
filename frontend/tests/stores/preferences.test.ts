import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { usePreferencesStore } from '@/stores/preferences'

const PRECISION_KEY = 'floor-plan:display-precision'
const GRID_KEY = 'floor-plan:grid-size'
const SECTIONS_KEY = 'floor-plan:expanded-sections'

describe('usePreferencesStore (spec §5.9 tier 1)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('defaults to 1/8" lengths, a 3" grid and collapsed sections', () => {
    const preferences = usePreferencesStore()

    expect(preferences.displayPrecisionIn).toBe(1 / 8)
    expect(preferences.gridSizeIn).toBe(3)
    expect(preferences.isExpanded('plan-defaults')).toBe(false)
    expect(preferences.isExpanded('archived-plans')).toBe(false)
  })

  it('restores every preference in a new session', async () => {
    const preferences = usePreferencesStore()
    preferences.displayPrecisionIn = 1 / 2
    preferences.gridSizeIn = 6
    preferences.setExpanded('archived-plans', true)
    await nextTick()

    setActivePinia(createPinia())
    const restored = usePreferencesStore()

    expect(restored.displayPrecisionIn).toBe(1 / 2)
    expect(restored.gridSizeIn).toBe(6)
    expect(restored.isExpanded('archived-plans')).toBe(true)
    expect(restored.isExpanded('plan-defaults')).toBe(false)
  })

  it.each(['', '0', '-3', 'NaN', '{not json', 'null', '0.3', '[]'])(
    'falls back to the defaults on the unusable stored value %j',
    (stored) => {
      for (const key of [PRECISION_KEY, GRID_KEY, SECTIONS_KEY]) {
        window.localStorage.setItem(key, stored)
      }

      const preferences = usePreferencesStore()

      expect(preferences.displayPrecisionIn).toBe(1 / 8)
      expect(preferences.gridSizeIn).toBe(3)
      expect(preferences.isExpanded('plan-defaults')).toBe(false)
    },
  )

  it('keeps the readable section states when another one is corrupt', () => {
    window.localStorage.setItem(
      SECTIONS_KEY,
      JSON.stringify({ 'plan-defaults': 'yes', 'archived-plans': true }),
    )

    const preferences = usePreferencesStore()

    expect(preferences.isExpanded('plan-defaults')).toBe(false)
    expect(preferences.isExpanded('archived-plans')).toBe(true)
  })

  it('still applies a change for the session when storage refuses it', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const preferences = usePreferencesStore()

    preferences.gridSizeIn = 12
    await nextTick()

    expect(preferences.gridSizeIn).toBe(12)
  })
})
