import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import EditorPage from '@/pages/EditorPage.vue'
import { getPlan } from '@/persistence/plans'
import { useEditorStore } from '@/stores/editor'
import { makeDevice, makeDocument, makePlan, makeWall } from '../helpers/planFactory'

vi.mock('@/persistence/plans')

const MORE = '[aria-label="Device inspector"] details'
const LOAD = '[aria-label="Device inspector"] input[aria-label="Load override in watts"]'
const NOTES = 'textarea[aria-label="Device notes"]'

async function mountEditor() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/plans/:id', name: 'editor', component: EditorPage },
      { path: '/', name: 'plans', component: { template: '<div />' } },
    ],
  })
  await router.push('/plans/plan-1')
  await router.isReady()
  const wrapper = mount(EditorPage, {
    global: { plugins: [pinia, router] },
    attachTo: document.body,
  })
  await flushPromises()
  const store = useEditorStore()

  async function select(kind: 'device' | 'wall', id: string): Promise<void> {
    store.select([{ kind, id }])
    await flushPromises()
  }

  return { wrapper, store, select }
}

async function openMore(wrapper: VueWrapper): Promise<void> {
  const details = wrapper.get<HTMLDetailsElement>(MORE)
  details.element.open = true
  await details.trigger('toggle')
}

function isOpen(wrapper: VueWrapper): boolean {
  return wrapper.get<HTMLDetailsElement>(MORE).element.open
}

describe('EditorPage "More" expander of the Inspector (spec §6.2)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    )
    vi.mocked(getPlan).mockResolvedValue(
      makePlan({
        document: makeDocument({
          walls: [makeWall({ id: 'wall' })],
          devices: [
            makeDevice({ id: 'a', type: 'baseboard_heater' }),
            makeDevice({ id: 'b', type: 'outlet' }),
          ],
        }),
      }),
    )
  })

  it('stays open and focused while an edit is applied, undone and redone', async () => {
    const { wrapper, store, select } = await mountEditor()
    await select('device', 'a')
    await openMore(wrapper)
    const load = wrapper.get<HTMLInputElement>(LOAD)
    load.element.focus()

    await load.setValue('800')
    await load.trigger('keydown', { key: 'Enter' })
    expect(store.document?.devices[0].load_w).toBe(800)

    store.undo()
    await flushPromises()
    expect(load.element.value).toBe('')
    store.redo()
    await flushPromises()

    expect(load.element.value).toBe('800')
    expect(isOpen(wrapper)).toBe(true)
    expect(document.activeElement).toBe(load.element)
    wrapper.unmount()
  })

  it('keeps focus in the field when another device is selected', async () => {
    const { wrapper, select } = await mountEditor()
    await select('device', 'a')
    await openMore(wrapper)
    const notes = wrapper.get<HTMLTextAreaElement>(NOTES)
    notes.element.focus()

    await select('device', 'b')

    expect(isOpen(wrapper)).toBe(true)
    expect(document.activeElement).toBe(notes.element)
    wrapper.unmount()
  })

  it('is still open on the next device after selecting something else', async () => {
    const { wrapper, select } = await mountEditor()
    await select('device', 'a')
    await openMore(wrapper)

    await select('wall', 'wall')
    await select('device', 'b')

    expect(isOpen(wrapper)).toBe(true)
    wrapper.unmount()
  })

  it('shows the load a changed plan default leaves on an existing device', async () => {
    const { wrapper, store, select } = await mountEditor()
    await select('device', 'a')
    expect(wrapper.get(`${MORE} summary`).text()).toBe('More')

    store.mutate({ type: 'setDeviceDefaultLoad', deviceType: 'baseboard_heater', loadW: 750 })
    await flushPromises()

    expect(isOpen(wrapper)).toBe(false)
    expect(wrapper.get(`${MORE} summary`).text()).toBe('More (Load 1000 W)')
    wrapper.unmount()
  })
})
