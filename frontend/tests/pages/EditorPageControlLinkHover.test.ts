import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import ToolRail from '@/components/editor/ToolRail.vue'
import type { ToolId } from '@/components/editor/tools'
import ViewportCanvas from '@/components/editor/ViewportCanvas.vue'
import EditorPage from '@/pages/EditorPage.vue'
import { getPlan } from '@/persistence/plans'
import { useEditorStore } from '@/stores/editor'
import { useLayersStore } from '@/stores/layers'
import type { Device, Point } from '@/types/plan'
import {
  makeCircuit,
  makeControlLink,
  makeDevice,
  makeDocument,
  makePlan,
  makeWall,
  makeWire,
} from '../helpers/planFactory'

vi.mock('@/persistence/plans')

const SWITCH_AT: Point = { x: 100, y: 200 }
const LIGHT_AT: Point = { x: 200, y: 200 }
const OUTLET_AT: Point = { x: 300, y: 200 }
const WALL_AT: Point = { x: 60, y: 0 }
const EMPTY_AT: Point = { x: 200, y: 320 }
const NO_MODIFIERS = { shift: false, alt: false, ctrl: false }

function freeDevice(id: string, type: Device['type'], position: Point): Device {
  return makeDevice({ id, type, attachment: null, position: { ...position } })
}

describe('EditorPage control-link arcs on hover (spec D6)', () => {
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
            freeDevice('switch', 'switch', SWITCH_AT),
            freeDevice('light', 'ceiling_light', LIGHT_AT),
            freeDevice('outlet', 'outlet', OUTLET_AT),
          ],
          circuits: [makeCircuit({ id: 'c1' })],
          wires: [
            makeWire({
              id: 'wire',
              circuit_id: 'c1',
              from_device_id: 'light',
              to_device_id: 'outlet',
            }),
          ],
          control_links: [makeControlLink({ switch_id: 'switch', target_id: 'light' })],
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

  async function hover(point: Point | null): Promise<void> {
    canvas().vm.$emit('cursor-move', point)
    await flushPromises()
  }

  async function press(point: Point): Promise<void> {
    canvas().vm.$emit('canvas-press', point, NO_MODIFIERS)
    await flushPromises()
  }

  async function pickTool(tool: ToolId): Promise<void> {
    wrapper.findComponent(ToolRail).vm.$emit('select', tool)
    await flushPromises()
  }

  /** Markup of every drawn arc, so hover and selection can be compared as drawn. */
  function arcs(): string[] {
    return wrapper.findAll('g[aria-label="Control links"] path').map((path) => path.html())
  }

  it.each([
    ['switch', SWITCH_AT],
    ['light', LIGHT_AT],
  ])('draws for a hovered %s what selecting it draws', async (id, at) => {
    expect(arcs()).toEqual([])
    await hover(at)
    const hovered = arcs()
    expect(hovered).toHaveLength(1)

    await hover(null)
    useEditorStore().select([{ kind: 'device', id }])
    await flushPromises()

    expect(arcs()).toEqual(hovered)
  })

  it('draws an arc once when its device is both hovered and selected', async () => {
    useEditorStore().select([{ kind: 'device', id: 'switch' }])
    await hover(LIGHT_AT)
    expect(arcs()).toHaveLength(1)
  })

  it.each([
    ['empty canvas', EMPTY_AT],
    ['an unlinked device', OUTLET_AT],
    ['nothing, off the canvas', null],
  ])('drops the arc when the cursor moves to %s', async (_, to) => {
    await hover(LIGHT_AT)
    expect(arcs()).toHaveLength(1)
    await hover(to)
    expect(arcs()).toEqual([])
  })

  it('draws nothing for a device hidden with its layer (spec E7)', async () => {
    await hover(LIGHT_AT)
    useLayersStore().devicesVisible = false
    await flushPromises()
    expect(arcs()).toEqual([])
  })

  it('draws nothing for a device hidden with its circuit (spec C6)', async () => {
    useLayersStore().setCircuitAxisVisible('c1', 'devices', false)
    await hover(LIGHT_AT)
    expect(arcs()).toEqual([])
  })

  it('still draws on a locked layer, which hovering does not edit (spec E7)', async () => {
    useLayersStore().devicesLocked = true
    await hover(LIGHT_AT)
    expect(arcs()).toHaveLength(1)
  })

  it('ignores the linked devices a drag passes over', async () => {
    await press(WALL_AT)
    await hover(LIGHT_AT)
    expect(useEditorStore().document?.walls[0].vertices[0].y).not.toBe(0)
    expect(arcs()).toEqual([])

    canvas().vm.$emit('canvas-release', LIGHT_AT)
    await hover(SWITCH_AT)
    expect(arcs()).toHaveLength(1)
  })

  it('ignores the linked devices a selection band passes over', async () => {
    await press(EMPTY_AT)
    await hover(LIGHT_AT)
    expect(arcs()).toEqual([])
  })

  it('ignores hovering while a wall split takes the next click (spec S3)', async () => {
    useEditorStore().select([{ kind: 'wall', id: 'w' }])
    await hover(LIGHT_AT)
    expect(arcs()).toHaveLength(1)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }))
    await flushPromises()
    expect(arcs()).toEqual([])
  })

  it('keeps the arc of a hovered device through its own drag', async () => {
    await hover(LIGHT_AT)
    await press(LIGHT_AT)
    expect(arcs()).toHaveLength(1)
    await hover({ x: 230, y: 230 })
    expect(arcs()).toHaveLength(1)
  })

  it.each<[ToolId, number]>([
    ['device', 1],
    ['wire', 0],
    ['wall', 0],
  ])('with the %s tool, a hovered device draws %i arc(s)', async (tool, count) => {
    await pickTool(tool)
    await hover(LIGHT_AT)
    expect(arcs()).toHaveLength(count)
  })
})
