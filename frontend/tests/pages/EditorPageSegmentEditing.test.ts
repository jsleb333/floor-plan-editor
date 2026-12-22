import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { getPlan } from '@/persistence/plans'
import ViewportCanvas from '@/components/editor/ViewportCanvas.vue'
import EditorPage from '@/pages/EditorPage.vue'
import { useEditorStore } from '@/stores/editor'
import { useLayersStore } from '@/stores/layers'
import type { Point } from '@/types/plan'
import { makeDocument, makePlan, makeWall } from '../helpers/planFactory'

vi.mock('@/persistence/plans')

const ON_FIRST_SEGMENT = { x: 60, y: 0 }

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
  const canvas = wrapper.findComponent(ViewportCanvas)

  async function clickCanvas(point: Point): Promise<void> {
    canvas.vm.$emit('canvas-press', point, { shift: false, alt: false, ctrl: false })
    canvas.vm.$emit('canvas-release', point)
    await flushPromises()
  }

  return { wrapper, canvas, clickCanvas, store: useEditorStore(), layers: useLayersStore() }
}

/** Presses keys where the browser would send them: the focused element. */
async function press(...keys: string[]): Promise<void> {
  for (const key of keys) {
    const target = document.activeElement ?? document.body
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  }
  await flushPromises()
}

describe('EditorPage segment editing on the canvas (spec S3b)', () => {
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
          walls: [
            makeWall({
              id: 'l',
              vertices: [
                { x: 0, y: 0 },
                { x: 120, y: 0 },
                { x: 120, y: 96 },
              ],
            }),
          ],
        }),
      }),
    )
  })

  describe('typing a length', () => {
    it('shows the text at the segment and applies it on Enter', async () => {
      const { wrapper, store, clickCanvas } = await mountEditor()
      await clickCanvas(ON_FIRST_SEGMENT)
      const overlay = wrapper.get('g[aria-label="Active segment"]')

      await press('1', '5', '0')
      expect(overlay.get('text').text()).toContain('150')
      await press('Enter')

      expect(store.document?.walls[0].vertices[0]).toEqual({ x: -30, y: 0 })
      expect(overlay.find('text').exists()).toBe(false)
      wrapper.unmount()
    })

    it('explains a refusal in the Inspector, as a length typed there does', async () => {
      const { wrapper, clickCanvas } = await mountEditor()
      await clickCanvas(ON_FIRST_SEGMENT)
      await wrapper.get('[aria-label="Lock segment 1"]').trigger('click')

      await press('9')

      const inspector = wrapper.get('[aria-label="Wall inspector"]')
      expect(inspector.get('[role="alert"]').text()).toContain('Segment 1 is locked')
      wrapper.unmount()
    })

    it('keeps the wall when Backspace is held past the typed text, and deletes on a new press', async () => {
      const { wrapper, store, clickCanvas } = await mountEditor()
      await clickCanvas(ON_FIRST_SEGMENT)
      await press('1', 'Backspace')

      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Backspace', repeat: true, bubbles: true }),
      )
      expect(store.document?.walls).toHaveLength(1)

      await press('Backspace')
      expect(store.document?.walls).toHaveLength(0)
      wrapper.unmount()
    })

    it('drops the typed text before an armed split on Esc', async () => {
      const { wrapper, clickCanvas } = await mountEditor()
      await clickCanvas(ON_FIRST_SEGMENT)
      await press('k', '5', 'Escape')
      expect(wrapper.find('[aria-label="Typed length"]').exists()).toBe(false)
      expect(wrapper.text()).toContain('Click the wall where it splits')

      await press('Escape')
      expect(wrapper.text()).toContain('Pick a point on the wall')
      wrapper.unmount()
    })

    it('does nothing once structure is locked (spec E7)', async () => {
      const { wrapper, layers, clickCanvas } = await mountEditor()
      await clickCanvas(ON_FIRST_SEGMENT)
      layers.structureLocked = true
      await flushPromises()

      await press('5')

      expect(wrapper.find('g[aria-label="Active segment"]').exists()).toBe(false)
      expect(wrapper.find('[aria-label="Typed length"]').exists()).toBe(false)
      wrapper.unmount()
    })
  })

  describe('segment menu', () => {
    type Canvas = Awaited<ReturnType<typeof mountEditor>>['canvas']

    /** Right-clicks the canvas; returns the event, prevented when the editor's menu opened. */
    async function rightClick(canvas: Canvas, point: Point): Promise<MouseEvent> {
      const event = new MouseEvent('contextmenu', { button: 2, cancelable: true })
      canvas.vm.$emit('canvas-context-menu', point, event)
      await flushPromises()
      return event
    }

    function menu(): Element | null {
      return document.body.querySelector('[role="menu"]')
    }

    async function choose(label: string): Promise<void> {
      const item = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (candidate) => candidate.textContent?.trim() === label,
      )
      if (!item) throw new Error(`no "${label}" item`)
      item.click()
      await flushPromises()
    }

    it('selects the wall and locks the segment under the cursor, as one undo step', async () => {
      const { wrapper, canvas, store } = await mountEditor()

      const event = await rightClick(canvas, { x: 120, y: 50 })
      expect(event.defaultPrevented).toBe(true)
      expect([...store.selectedWallIds]).toEqual(['l'])

      await choose('Lock segment 2')
      expect(menu()).toBeNull()
      expect(store.document?.walls[0].locked_segments).toEqual([1])
      store.undo()
      expect(store.document?.walls[0].locked_segments).toEqual([])
      expect(store.canUndo).toBe(false)
      wrapper.unmount()
    })

    it('leaves the browser its own menu off the walls and under another tool', async () => {
      const { wrapper, canvas } = await mountEditor()
      expect((await rightClick(canvas, { x: 60, y: 60 })).defaultPrevented).toBe(false)
      expect(menu()).toBeNull()

      await press('w')
      expect((await rightClick(canvas, ON_FIRST_SEGMENT)).defaultPrevented).toBe(false)
      expect(menu()).toBeNull()
      wrapper.unmount()
    })

    it.each(['structureLocked', 'structureVisible'] as const)(
      'stays shut, or shuts, when structure is not editable (%s, spec E7)',
      async (flag) => {
        const { wrapper, canvas, layers } = await mountEditor()
        await rightClick(canvas, ON_FIRST_SEGMENT)
        layers[flag] = flag === 'structureLocked'
        await flushPromises()
        expect(menu()).toBeNull()

        await rightClick(canvas, ON_FIRST_SEGMENT)
        expect(menu()).toBeNull()
        wrapper.unmount()
      },
    )

    it('closes on Esc, keeping the selection', async () => {
      const { wrapper, canvas, store } = await mountEditor()
      await rightClick(canvas, ON_FIRST_SEGMENT)
      await press('Escape')
      expect(menu()).toBeNull()
      expect([...store.selectedWallIds]).toEqual(['l'])
      wrapper.unmount()
    })

    it('closes when the view pans or zooms', async () => {
      const { wrapper, canvas } = await mountEditor()
      await rightClick(canvas, ON_FIRST_SEGMENT)
      canvas.vm.$emit('viewport-change', { center: { x: 5, y: 5 }, zoom: 2 })
      await flushPromises()
      expect(menu()).toBeNull()
      wrapper.unmount()
    })

    it('keeps the keys to itself: arrows do not nudge, Delete does not delete', async () => {
      const { wrapper, canvas, store } = await mountEditor()
      await rightClick(canvas, ON_FIRST_SEGMENT)
      await press('ArrowDown', 'Delete', '5')
      expect(menu()).not.toBeNull()
      expect(store.canUndo).toBe(false)
      expect(wrapper.find('[aria-label="Typed length"]').exists()).toBe(false)
      wrapper.unmount()
    })
  })
})
