import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { getPlan } from '@/persistence/plans'
import ViewportCanvas from '@/components/editor/ViewportCanvas.vue'
import EditorPage from '@/pages/EditorPage.vue'
import { useEditorStore } from '@/stores/editor'
import { deriveJoints } from '@/utils/geometry'
import { makeDocument, makePlan, makeWall } from '../helpers/planFactory'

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

/** An L drawn as one wall, and a stub continuing it from (120, 96). */
function walls() {
  return [
    makeWall({
      id: 'l',
      vertices: [
        { x: 0, y: 0 },
        { x: 120, y: 0 },
        { x: 120, y: 96 },
      ],
    }),
    makeWall({
      id: 'stub',
      vertices: [
        { x: 120, y: 96 },
        { x: 40, y: 96 },
      ],
    }),
  ]
}

describe('EditorPage wall split and join (spec S3)', () => {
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
      makePlan({ document: makeDocument({ walls: walls(), joints: deriveJoints(walls()) }) }),
    )
  })

  it('splits the selected wall at a vertex from the Inspector, selecting both pieces', async () => {
    const { wrapper, store } = await mountEditor()
    store.select([{ kind: 'wall', id: 'l' }])
    await flushPromises()

    await wrapper.get('button[aria-label="Split at vertex 2"]').trigger('click')

    expect(store.document?.walls).toHaveLength(3)
    expect([...store.selectedWallIds]).toHaveLength(2)
    expect(store.selectedWallIds.has('l')).toBe(true)
    store.undo()
    expect(store.document?.walls).toHaveLength(2)
    wrapper.unmount()
  })

  it('arms picking a split point with K and cancels it with Esc', async () => {
    const { wrapper, store } = await mountEditor()
    store.select([{ kind: 'wall', id: 'l' }])
    await flushPromises()

    press('k')
    await flushPromises()
    expect(wrapper.text()).toContain('Click the wall where it splits')

    press('Escape')
    await flushPromises()
    expect(wrapper.text()).toContain('Pick a point on the wall')
    expect(store.selectedWallIds.has('l')).toBe(true)
    wrapper.unmount()
  })

  it('previews the cut under the cursor once armed, and splits there on click', async () => {
    const { wrapper, store } = await mountEditor()
    store.select([{ kind: 'wall', id: 'l' }])
    await flushPromises()
    press('k')
    const canvas = wrapper.findComponent(ViewportCanvas)

    canvas.vm.$emit('cursor-move', { x: 60, y: 1 })
    await flushPromises()
    expect(wrapper.find('g[aria-label="Split point"]').exists()).toBe(true)

    canvas.vm.$emit('canvas-press', { x: 60, y: 1 }, { shift: false, alt: false })
    await flushPromises()

    expect(store.document?.walls).toHaveLength(3)
    expect(store.document?.walls[0].vertices).toEqual([
      { x: 0, y: 0 },
      { x: 60, y: 0 },
    ])
    expect(wrapper.find('g[aria-label="Split point"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('joins the two selected walls with J into the first selected', async () => {
    const { wrapper, store } = await mountEditor()
    store.select([
      { kind: 'wall', id: 'l' },
      { kind: 'wall', id: 'stub' },
    ])
    await flushPromises()
    expect(wrapper.text()).toContain('Join walls')

    press('j')
    await flushPromises()

    expect(store.document?.walls.map((wall) => wall.id)).toEqual(['l'])
    expect(store.document?.walls[0].vertices).toHaveLength(4)
    expect([...store.selectedWallIds]).toEqual(['l'])
    wrapper.unmount()
  })
})
