import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { getPlan } from '@/persistence/plans'
import EditorPage from '@/pages/EditorPage.vue'
import { useEditorStore } from '@/stores/editor'
import {
  makeCircuit,
  makeDevice,
  makeDocument,
  makeLabel,
  makePlan,
  makeWall,
  makeWire,
} from '../helpers/planFactory'

vi.mock('@/persistence/plans')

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
  return { wrapper, store: useEditorStore() }
}

function press(key: string): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

describe('EditorPage Delete key', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    )
    vi.mocked(getPlan).mockResolvedValue(
      makePlan({ document: makeDocument({ labels: [makeLabel({ id: 'label-1' })] }) }),
    )
  })

  it.each(['Delete', 'Backspace'])(
    'removes the selection with %s while the wall tool is armed',
    async (key) => {
      const { wrapper, store } = await mountEditor()
      store.select([{ kind: 'label', id: 'label-1' }])

      press(key)
      await flushPromises()

      expect(store.document?.labels).toHaveLength(0)
      wrapper.unmount()
    },
  )

  it('asks about the wires when the selected wall carries a wired device', async () => {
    vi.mocked(getPlan).mockResolvedValue(
      makePlan({
        document: makeDocument({
          walls: [makeWall()],
          circuits: [makeCircuit()],
          devices: [
            makeDevice({ id: 'panel', type: 'panel', attachment: null, position: { x: 0, y: 50 } }),
            makeDevice(),
          ],
          wires: [makeWire()],
        }),
      }),
    )
    const { wrapper, store } = await mountEditor()
    store.select([{ kind: 'wall', id: 'wall-1' }])

    press('Delete')
    await flushPromises()

    expect(wrapper.text()).toContain('Deleting 1 wall and 1 device: 1 wire is connected.')
    expect(store.document?.walls).toHaveLength(1)

    press('Escape')
    await flushPromises()

    expect(wrapper.text()).not.toContain('Deleting 1 wall')
    expect(store.document?.walls).toHaveLength(1)

    press('Delete')
    await flushPromises()
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Delete wires')
      ?.trigger('click')

    expect(store.document?.walls).toEqual([])
    expect(store.document?.wires).toEqual([])
    wrapper.unmount()
  })

  it('does nothing when nothing is selected', async () => {
    const { wrapper, store } = await mountEditor()

    press('Delete')
    await flushPromises()

    expect(store.document?.labels).toHaveLength(1)
    wrapper.unmount()
  })
})
