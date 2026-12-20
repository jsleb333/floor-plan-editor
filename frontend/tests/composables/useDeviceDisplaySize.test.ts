import { beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'

import {
  DEFAULT_DEVICE_DISPLAY_SIZE,
  DEVICE_DISPLAY_SIZES,
  useDeviceDisplaySize,
} from '@/composables/useDeviceDisplaySize'

describe('useDeviceDisplaySize', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('starts at the default size', () => {
    expect(useDeviceDisplaySize().size.value).toBe(DEFAULT_DEVICE_DISPLAY_SIZE)
  })

  it('steps through the sizes and back to the default on reset', () => {
    const { size, increase, decrease, reset } = useDeviceDisplaySize()

    increase()
    expect(size.value).toBe(1.25)
    decrease()
    decrease()
    expect(size.value).toBe(0.75)
    reset()
    expect(size.value).toBe(DEFAULT_DEVICE_DISPLAY_SIZE)
  })

  it('stops at both ends of the range', () => {
    const display = useDeviceDisplaySize()
    for (let i = 0; i < DEVICE_DISPLAY_SIZES.length; i++) display.increase()

    expect(display.size.value).toBe(DEVICE_DISPLAY_SIZES.at(-1))
    expect(display.canIncrease.value).toBe(false)

    for (let i = 0; i < DEVICE_DISPLAY_SIZES.length; i++) display.decrease()

    expect(display.size.value).toBe(DEVICE_DISPLAY_SIZES[0])
    expect(display.canDecrease.value).toBe(false)
  })

  it('persists the size so a new instance restores it', async () => {
    useDeviceDisplaySize().increase()
    await nextTick()

    expect(useDeviceDisplaySize().size.value).toBe(1.25)
  })

  it('ignores a stored value outside the size steps', () => {
    window.localStorage.setItem('floor-plan:device-display-size', '7')

    expect(useDeviceDisplaySize().size.value).toBe(DEFAULT_DEVICE_DISPLAY_SIZE)
  })
})
