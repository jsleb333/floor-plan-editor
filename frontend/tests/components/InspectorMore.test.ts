import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import InspectorMore from '@/components/editor/InspectorMore.vue'

function mountMore(setValues: readonly string[] = []): VueWrapper {
  return mount(InspectorMore, {
    props: { setValues },
    slots: { default: '<input aria-label="Rare field" />' },
    attachTo: document.body,
  })
}

function isOpen(wrapper: VueWrapper): boolean {
  return wrapper.get<HTMLDetailsElement>('details').element.open
}

async function toggle(wrapper: VueWrapper): Promise<void> {
  const details = wrapper.get<HTMLDetailsElement>('details')
  details.element.open = !details.element.open
  await details.trigger('toggle')
}

describe('InspectorMore (spec §6.2)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    setActivePinia(createPinia())
    document.body.innerHTML = ''
  })

  it('starts collapsed, saying only "More" when nothing inside is set', () => {
    const wrapper = mountMore()

    expect(isOpen(wrapper)).toBe(false)
    expect(wrapper.get('summary').text()).toBe('More')
  })

  it('lists the values set inside while collapsed, and not once they are visible', async () => {
    const wrapper = mountMore(['Load 1000 W', 'notes'])
    expect(wrapper.get('summary').text()).toBe('More (Load 1000 W · notes)')

    await toggle(wrapper)
    expect(wrapper.get('summary').text()).toBe('More')

    await toggle(wrapper)
    expect(wrapper.get('summary').text()).toBe('More (Load 1000 W · notes)')
  })

  it('remembers being opened in a new session', async () => {
    const wrapper = mountMore()
    await toggle(wrapper)
    await flushPromises()
    wrapper.unmount()

    setActivePinia(createPinia())

    expect(isOpen(mountMore())).toBe(true)
  })
})
