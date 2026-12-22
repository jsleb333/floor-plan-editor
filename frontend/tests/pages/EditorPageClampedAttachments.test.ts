import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { getPlan } from '@/persistence/plans'
import EditorPage from '@/pages/EditorPage.vue'
import { useEditorStore } from '@/stores/editor'
import { useLayersStore } from '@/stores/layers'
import type { Wall } from '@/types/plan'
import {
  makeCircuit,
  makeDevice,
  makeDimension,
  makeDocument,
  makeOpening,
  makePlan,
  makeWall,
  makeWire,
} from '../helpers/planFactory'

vi.mock('@/persistence/plans')

const FAR = 5000

function wallOfLength(lengthIn: number): Wall {
  return makeWall({
    thickness_in: 4.5,
    vertices: [
      { x: FAR, y: 0 },
      { x: FAR + lengthIn, y: 0 },
    ],
  })
}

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

  async function resizeWall(lengthIn: number): Promise<void> {
    store.mutate({ type: 'updateWall', wallId: 'wall-1', wall: wallOfLength(lengthIn) })
    await flushPromises()
  }
  const indicator = () => wrapper.find('footer button[aria-label$="wall segment"]')
  const list = () => wrapper.find('section[aria-label="Clamped elements"]')
  const rows = () => list().findAll('li')

  return { wrapper, store, layers: useLayersStore(), resizeWall, indicator, list, rows }
}

describe('EditorPage clamped attachments (spec §4.2)', () => {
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
          walls: [wallOfLength(120)],
          openings: [makeOpening({ t: 100 })],
          devices: [
            makeDevice({
              label: 'Freezer',
              attachment: { wall_id: 'wall-1', segment_index: 0, t: 110, side: 'left' },
            }),
          ],
          dimensions: [
            makeDimension({
              anchor2: { kind: 'segment', wall_id: 'wall-1', segment_index: 0, t: 90, side: null },
            }),
          ],
        }),
      }),
    )
  })

  it('shows nothing until a segment shrinks, and nothing again once it grows back', async () => {
    const { wrapper, resizeWall, indicator, list } = await mountEditor()
    expect(indicator().exists()).toBe(false)
    expect(list().exists()).toBe(false)

    await resizeWall(60)
    expect(indicator().text()).toBe('3')
    expect(list().exists()).toBe(true)

    await resizeWall(120)
    expect(indicator().exists()).toBe(false)
    expect(list().exists()).toBe(false)
    wrapper.unmount()
  })

  it('names each element, its wall and how far it is from where it was placed', async () => {
    const { wrapper, resizeWall, rows } = await mountEditor()
    await resizeWall(60)

    const texts = rows().map((row) => row.text())
    expect(texts).toHaveLength(3)
    expect(texts[0]).toContain('Door')
    expect(texts[0]).toContain('4 1/2" wall, segment 1')
    expect(texts[0]).toContain(`4'8"`)
    expect(texts[1]).toContain('Freezer')
    expect(texts[2]).toContain('Dimension')
    wrapper.unmount()
  })

  it('leads from the indicator to the list, whatever mode, tool and selection were active', async () => {
    const { wrapper, store, resizeWall, indicator, list } = await mountEditor()
    await resizeWall(60)
    await wrapper.get('[aria-label="Wall (W)"]').trigger('click')
    expect(list().exists()).toBe(false)
    await indicator().trigger('click')
    expect(list().exists()).toBe(true)

    store.select([{ kind: 'wall', id: 'wall-1' }])
    await flushPromises()
    expect(list().exists()).toBe(false)
    await indicator().trigger('click')
    expect(list().exists()).toBe(true)
    expect(store.selection.size).toBe(0)
    wrapper.unmount()
  })

  it('selects an entry and brings it into view', async () => {
    const { wrapper, store, resizeWall, rows } = await mountEditor()
    await resizeWall(60)

    await rows()[1].get('button').trigger('click')
    await flushPromises()

    expect([...store.selectedDeviceIds]).toEqual(['device-1'])
    expect(store.document?.viewport.center.x).toBeGreaterThan(FAR - 200)
    expect(store.document?.viewport.zoom).toBe(1)
    wrapper.unmount()
  })

  it('keeps an element where it is drawn as one undo step', async () => {
    const { wrapper, store, resizeWall, rows } = await mountEditor()
    await resizeWall(60)

    await rows()[1].get('button[aria-label="Keep Freezer where it is drawn"]').trigger('click')

    expect(store.document?.devices[0].attachment?.t).toBe(60)
    expect(rows()).toHaveLength(2)
    store.undo()
    await flushPromises()
    expect(store.document?.devices[0].attachment?.t).toBe(110)
    expect(rows()).toHaveLength(3)
    wrapper.unmount()
  })

  it('explains an opening too wide for its segment, with nothing to keep', async () => {
    const { wrapper, resizeWall, rows } = await mountEditor()
    await resizeWall(24)

    expect(rows()[0].text()).toContain('wider than')
    expect(rows()[0].findAll('button')).toHaveLength(1)
    wrapper.unmount()
  })

  it.each(['devicesLocked', 'devicesVisible'] as const)(
    'neither selects nor edits an element whose layer is not editable (%s, spec E7)',
    async (flag) => {
      const { wrapper, store, layers, resizeWall, rows } = await mountEditor()
      await resizeWall(60)
      const before = store.document

      layers[flag] = flag === 'devicesLocked'
      await flushPromises()

      for (const button of rows()[1].findAll('button')) {
        expect(button.attributes('disabled')).toBeDefined()
        await button.trigger('click')
      }
      expect(store.selection.size).toBe(0)
      expect(store.document).toBe(before)
      expect(rows()[0].get('button').attributes('disabled')).toBeUndefined()
      wrapper.unmount()
    },
  )

  it('neither selects nor keeps a device hidden with its circuit (spec C6)', async () => {
    const { wrapper, store, layers, resizeWall, rows } = await mountEditor()
    await resizeWall(60)
    store.mutate({
      type: 'addDevice',
      device: makeDevice({
        id: 'panel',
        type: 'panel',
        attachment: null,
        position: { x: 0, y: 90 },
      }),
    })
    store.mutate({ type: 'addCircuit', circuit: makeCircuit() })
    store.mutate({ type: 'addWire', wire: makeWire() })
    await flushPromises()
    expect(rows()[1].get('button').attributes('disabled')).toBeUndefined()

    layers.setCircuitAxisVisible('circuit-1', 'devices', false)
    await flushPromises()

    for (const button of rows()[1].findAll('button')) {
      expect(button.attributes('disabled')).toBeDefined()
    }
    wrapper.unmount()
  })
})
