import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import type { Ref } from 'vue'

import { OUTSIDE_CHANGE_POLL_MS, useOutsideChangeWatch } from '@/composables/useOutsideChangeWatch'

interface Host {
  wrapper: VueWrapper
  error: Ref<string | null>
}

/** Mounts a component that watches with `check`. */
function mountWatch(check: () => Promise<void>): Host {
  let error: Ref<string | null> | null = null
  const component = defineComponent({
    setup() {
      error = useOutsideChangeWatch(check).error
      return () => h('div')
    },
  })
  const wrapper = mount(component)
  if (!error) throw new Error('the watch did not start')
  return { wrapper, error }
}

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
}

describe('useOutsideChangeWatch', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setHidden(false)
  })

  afterEach(() => {
    vi.useRealTimers()
    setHidden(false)
  })

  it('checks on every tick while mounted, and stops once unmounted', async () => {
    const check = vi.fn(() => Promise.resolve())
    const { wrapper } = mountWatch(check)

    await vi.advanceTimersByTimeAsync(OUTSIDE_CHANGE_POLL_MS * 2)
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(OUTSIDE_CHANGE_POLL_MS * 2)

    expect(check).toHaveBeenCalledTimes(2)
  })

  it('checks at once when the window regains focus or the tab becomes visible', async () => {
    const check = vi.fn(() => Promise.resolve())
    mountWatch(check)

    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)

    expect(check).toHaveBeenCalledTimes(2)
  })

  it('does not check from a hidden tab', async () => {
    const check = vi.fn(() => Promise.resolve())
    mountWatch(check)
    setHidden(true)

    await vi.advanceTimersByTimeAsync(OUTSIDE_CHANGE_POLL_MS * 3)

    expect(check).not.toHaveBeenCalled()
  })

  it('reports a failed check until a check succeeds again', async () => {
    const check = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('Server unreachable'))
      .mockResolvedValue(undefined)
    const { error } = mountWatch(check)

    await vi.advanceTimersByTimeAsync(OUTSIDE_CHANGE_POLL_MS)
    expect(error.value).toBe('Server unreachable')

    await vi.advanceTimersByTimeAsync(OUTSIDE_CHANGE_POLL_MS)
    expect(error.value).toBeNull()
  })
})
