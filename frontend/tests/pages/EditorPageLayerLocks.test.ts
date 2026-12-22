import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { getPlan } from '@/persistence/plans'
import EditorSidePanel from '@/components/editor/EditorSidePanel.vue'
import EditorPage from '@/pages/EditorPage.vue'
import { useEditorStore } from '@/stores/editor'
import { useLayersStore } from '@/stores/layers'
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
  return { wrapper, store: useEditorStore(), layers: useLayersStore() }
}

function press(key: string): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

describe('EditorPage layer locks (spec E7)', () => {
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
      makePlan({
        document: makeDocument({
          walls: [makeWall({ id: 'w1' })],
          labels: [makeLabel({ id: 'label-1' })],
        }),
      }),
    )
  })

  it.each(['annotationsLocked', 'annotationsVisible'] as const)(
    'drops a selected element from the selection when its layer flips (%s) and Delete spares it',
    async (flag) => {
      const { wrapper, store, layers } = await mountEditor()
      store.select([
        { kind: 'label', id: 'label-1' },
        { kind: 'wall', id: 'w1' },
      ])

      layers[flag] = flag === 'annotationsLocked'
      await flushPromises()

      expect(store.isSelected({ kind: 'label', id: 'label-1' })).toBe(false)
      expect(store.isSelected({ kind: 'wall', id: 'w1' })).toBe(true)
      press('Delete')
      await flushPromises()
      expect(store.document?.labels).toHaveLength(1)
      expect(store.document?.walls).toHaveLength(0)
      wrapper.unmount()
    },
  )

  it('still asks about the wires of a wall when the devices layer is locked', async () => {
    vi.mocked(getPlan).mockResolvedValue(
      makePlan({
        document: makeDocument({
          walls: [makeWall({ id: 'wall-1' })],
          circuits: [makeCircuit()],
          devices: [makeDevice({ id: 'panel', type: 'panel' }), makeDevice()],
          wires: [makeWire()],
        }),
      }),
    )
    const { wrapper, store, layers } = await mountEditor()
    layers.devicesLocked = true
    store.select([{ kind: 'wall', id: 'wall-1' }])

    press('Delete')
    await flushPromises()

    expect(wrapper.text()).toContain('Deleting 1 wall and 2 devices: 1 wire is connected.')
    expect(store.document?.walls).toHaveLength(1)
    wrapper.unmount()
  })

  it('cancels an armed control link when devices are locked', async () => {
    vi.mocked(getPlan).mockResolvedValue(
      makePlan({
        document: makeDocument({
          walls: [makeWall({ id: 'wall-1' })],
          devices: [makeDevice({ id: 'sw', type: 'switch' })],
        }),
      }),
    )
    const { wrapper, store, layers } = await mountEditor()
    store.select([{ kind: 'device', id: 'sw' }])
    await flushPromises()
    const panel = wrapper.findComponent(EditorSidePanel)
    panel.vm.$emit('arm-control-link', 'sw')
    await flushPromises()
    expect(panel.props('armedControlLinkSwitchId')).toBe('sw')

    layers.devicesLocked = true
    await flushPromises()

    expect(panel.props('armedControlLinkSwitchId')).toBeNull()
    wrapper.unmount()
  })

  it('disables the rail tools of a locked layer and pulls an armed one back to Select', async () => {
    const { wrapper, layers } = await mountEditor()
    await wrapper.get('[aria-label="Wall (W)"]').trigger('click')
    expect(wrapper.get('[aria-label="Wall (W)"]').attributes('aria-pressed')).toBe('true')

    layers.structureLocked = true
    await flushPromises()

    expect(wrapper.get('[aria-label="Wall (W)"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[aria-label="Select (V)"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.text()).toContain('locked')
    wrapper.unmount()
  })
})
