import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import ViewportCanvas from '@/components/editor/ViewportCanvas.vue'
import EditorPage from '@/pages/EditorPage.vue'
import { getPlan } from '@/persistence/plans'
import { useEditorStore } from '@/stores/editor'
import { useLayersStore } from '@/stores/layers'
import type { Point } from '@/types/plan'
import { makeDevice, makeDocument, makePlan, makeWall } from '../helpers/planFactory'

vi.mock('@/persistence/plans')

const LIGHT_AT: Point = { x: 200, y: 200 }
const DROP_AT: Point = { x: 260, y: 230 }
const CTRL = { shift: false, alt: false, ctrl: true }

describe('EditorPage Ctrl-drag duplicate (spec D3)', () => {
  let wrapper: VueWrapper

  beforeEach(async () => {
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
          walls: [makeWall({ id: 'w' })],
          devices: [
            makeDevice({
              id: 'light',
              type: 'ceiling_light',
              attachment: null,
              position: { ...LIGHT_AT },
            }),
          ],
        }),
      }),
    )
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
    wrapper = mount(EditorPage, {
      global: { plugins: [pinia, router] },
      attachTo: document.body,
    })
    await flushPromises()
  })

  afterEach(() => {
    wrapper.unmount()
  })

  function canvas() {
    return wrapper.findComponent(ViewportCanvas)
  }

  function startDrag(): void {
    canvas().vm.$emit('canvas-press', LIGHT_AT, CTRL)
    canvas().vm.$emit('cursor-move', DROP_AT)
  }

  function pressWithCtrl(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true }),
    )
  }

  function deviceIds(): string[] {
    return (useEditorStore().document?.devices ?? []).map((device) => device.id)
  }

  it('drops a copy on release and flags the canvas only while dragging', async () => {
    startDrag()
    await flushPromises()
    expect(canvas().props('duplicating')).toBe(true)

    canvas().vm.$emit('canvas-release', DROP_AT)
    await flushPromises()

    expect(canvas().props('duplicating')).toBe(false)
    expect(deviceIds()).toHaveLength(2)
  })

  it('cancels on Esc even with Ctrl still held', () => {
    startDrag()
    pressWithCtrl('Escape')
    canvas().vm.$emit('canvas-release', DROP_AT)

    expect(deviceIds()).toEqual(['light'])
    expect(useEditorStore().canUndo).toBe(false)
  })

  it('leaves no copy when the browser cancels the pointer', () => {
    startDrag()
    canvas().vm.$emit('canvas-cancel', DROP_AT)

    expect(deviceIds()).toEqual(['light'])
    expect(useEditorStore().canUndo).toBe(false)
  })

  it.each(['d', 'v'])('stays one undo step when Ctrl+%s is hit mid-drag', (key) => {
    const store = useEditorStore()
    store.select([{ kind: 'device', id: 'light' }])
    store.copySelection()

    startDrag()
    pressWithCtrl(key)
    canvas().vm.$emit('cursor-move', { x: 280, y: 250 })
    canvas().vm.$emit('canvas-release', { x: 280, y: 250 })

    expect(deviceIds()).toHaveLength(2)
    store.undo()
    expect(deviceIds()).toEqual(['light'])
    expect(store.canUndo).toBe(false)
  })

  it.each(['devicesLocked', 'devicesVisible'] as const)(
    'copies nothing once %s takes the devices out of reach (spec E7)',
    async (flag) => {
      useLayersStore()[flag] = flag === 'devicesLocked'
      await flushPromises()

      startDrag()
      canvas().vm.$emit('canvas-release', DROP_AT)

      expect(deviceIds()).toEqual(['light'])
    },
  )
})
