import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import PlansHomePage from '@/pages/PlansHomePage.vue'
import { listPlans } from '@/persistence/plans'

vi.mock('@/persistence/plans')
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))

async function mountHome() {
  setActivePinia(createPinia())
  const wrapper = mount(PlansHomePage)
  await flushPromises()
  return { wrapper, details: wrapper.get<HTMLDetailsElement>('details') }
}

describe('PlansHomePage', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.mocked(listPlans).mockResolvedValue([
      {
        id: 'old',
        name: 'Old basement',
        description: '',
        updated_at: '2026-07-01T00:00:00Z',
        archived_at: '2026-07-02T00:00:00Z',
      },
    ])
  })

  it('reopens the archived plans as they were left (spec §5.9 tier 1)', async () => {
    const first = await mountHome()
    expect(first.details.element.open).toBe(false)
    first.details.element.open = true
    await first.details.trigger('toggle')
    first.wrapper.unmount()

    const second = await mountHome()
    expect(second.details.element.open).toBe(true)
    second.details.element.open = false
    await second.details.trigger('toggle')
    second.wrapper.unmount()

    const third = await mountHome()
    expect(third.details.element.open).toBe(false)
  })
})
