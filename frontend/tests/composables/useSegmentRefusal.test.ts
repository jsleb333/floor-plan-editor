import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { useSegmentRefusal } from '@/composables/useSegmentRefusal'
import type { UseSegmentRefusalReturn } from '@/composables/useSegmentRefusal'
import type { SegmentEditRefusal } from '@/engine/wallSegments'

const BLOCKED: SegmentEditRefusal = {
  severity: 'error',
  message: 'Blocked by locked segment 2.',
  blockingSegments: [1],
}
const UNREADABLE: SegmentEditRefusal = {
  severity: 'error',
  message: 'Enter a length.',
  blockingSegments: [],
}

describe('useSegmentRefusal', () => {
  const wallId = ref<string | null>('w')
  const flash = vi.fn()
  let scope = effectScope()

  function setup(): UseSegmentRefusalReturn {
    const result = scope.run(() => useSegmentRefusal({ wallId, flash }))
    if (!result) throw new Error('scope is not active')
    return result
  }

  beforeEach(() => {
    vi.useFakeTimers()
    flash.mockClear()
    wallId.value = 'w'
    scope = effectScope()
  })

  afterEach(() => {
    scope.stop()
    vi.useRealTimers()
  })

  it('shows a refusal, flashes its locks, and drops it after a while', () => {
    const { refusal, report } = setup()

    report(BLOCKED)
    expect(refusal.value).toEqual(BLOCKED)
    expect(flash).toHaveBeenCalledWith('w', [1])

    vi.advanceTimersByTime(10_000)
    expect(refusal.value).toBeNull()
  })

  it('flashes nothing when no lock is in the way', () => {
    const { report } = setup()
    report(UNREADABLE)
    expect(flash).not.toHaveBeenCalled()
  })

  it('retires the refusal once an edit goes through or another wall is edited', async () => {
    const { refusal, report } = setup()
    report(BLOCKED)
    report(null)
    expect(refusal.value).toBeNull()

    report(BLOCKED)
    wallId.value = 'other'
    await nextTick()
    expect(refusal.value).toBeNull()
  })
})
