import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import EditorPage from '@/pages/EditorPage.vue'
import { getPlan } from '@/persistence/plans'
import { useEditorStore } from '@/stores/editor'
import { useLayersStore } from '@/stores/layers'
import { makeDimension, makeDocument, makePlan, makeWall } from '../helpers/planFactory'

vi.mock('@/persistence/plans')

const PLACED = makeDimension({
  p1: { x: 0, y: -50 },
  p2: { x: 90, y: 0 },
  anchor2: { kind: 'segment', wall_id: 'wall-1', segment_index: 0, t: 90, side: null },
})

/** The editor with the plan's one dimension selected. */
async function mountWithDimensionSelected() {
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
  store.select([{ kind: 'dimension', id: PLACED.id }], 'replace')
  await flushPromises()
  const inspector = () => wrapper.find('section[aria-label="Dimension inspector"]')
  return { wrapper, store, layers: useLayersStore(), inspector }
}

describe('EditorPage dimension end editing (spec S8)', () => {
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
      makePlan({ document: makeDocument({ walls: [makeWall()], dimensions: [PLACED] }) }),
    )
  })

  it('makes each edit one undo step', async () => {
    const { wrapper, store, inspector } = await mountWithDimensionSelected()
    const stored = () => store.document?.dimensions[0]

    const distance = inspector().get('input[aria-label^="P2 distance"]')
    await distance.setValue("4'0")
    await distance.trigger('keydown', { key: 'Enter' })
    await inspector().get('button[aria-label="Release P2 to a free point"]').trigger('click')
    const slid = { ...PLACED, p2: { x: 48, y: 0 }, anchor2: { ...PLACED.anchor2, t: 48 } }
    expect(stored()).toEqual({ ...slid, anchor2: null })

    store.undo()
    expect(stored()).toEqual(slid)
    store.undo()
    expect(stored()).toEqual(PLACED)
    expect(store.canUndo).toBe(false)
    wrapper.unmount()
  })

  it.each(['annotationsLocked', 'annotationsVisible'] as const)(
    'closes the Inspector when %s makes the dimension inert (spec E7)',
    async (flag) => {
      const { wrapper, layers, inspector } = await mountWithDimensionSelected()
      expect(inspector().exists()).toBe(true)

      layers[flag] = !layers[flag]
      await flushPromises()

      expect(inspector().exists()).toBe(false)
      wrapper.unmount()
    },
  )
})
