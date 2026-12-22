import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import EditorSidePanel from '@/components/editor/EditorSidePanel.vue'
import ToolRail from '@/components/editor/ToolRail.vue'
import type { ToolId } from '@/components/editor/tools'
import ViewportCanvas from '@/components/editor/ViewportCanvas.vue'
import EditorPage from '@/pages/EditorPage.vue'
import { getPlan } from '@/persistence/plans'
import { useEditorStore } from '@/stores/editor'
import { useLayersStore } from '@/stores/layers'
import type { Device, Point, Wire } from '@/types/plan'
import {
  makeCircuit,
  makeControlLink,
  makeDevice,
  makeDocument,
  makePlan,
  makeWire,
} from '../helpers/planFactory'

vi.mock('@/persistence/plans')

const SWITCH_AT: Point = { x: 100, y: 200 }
const LIGHT_AT: Point = { x: 200, y: 200 }
const OUTLET_AT: Point = { x: 300, y: 200 }
const FAN_AT: Point = { x: 400, y: 200 }
const PANEL_AT: Point = { x: 500, y: 200 }
const EMPTY_AT: Point = { x: 200, y: 320 }
const PLAIN = { shift: false, alt: false, ctrl: false }
const CTRL = { ...PLAIN, ctrl: true }

function freeDevice(id: string, type: Device['type'], position: Point): Device {
  return makeDevice({ id, type, attachment: null, position: { ...position } })
}

function wire(id: string, circuitId: string, from: string, to: string): Wire {
  return makeWire({ id, circuit_id: circuitId, from_device_id: from, to_device_id: to })
}

/**
 * The light and the outlet are on `hidden`, whose devices each test hides; the
 * fan is on `hidden` and on `shown`; the switch, linked to the light, is on none.
 */
describe('EditorPage devices hidden with their circuit (spec C6, E7)', () => {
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
          devices: [
            freeDevice('panel', 'panel', PANEL_AT),
            freeDevice('switch', 'switch', SWITCH_AT),
            freeDevice('light', 'ceiling_light', LIGHT_AT),
            freeDevice('outlet', 'outlet', OUTLET_AT),
            freeDevice('fan', 'ceiling_light', FAN_AT),
          ],
          circuits: [makeCircuit({ id: 'hidden' }), makeCircuit({ id: 'shown', name: 'Shown' })],
          wires: [
            wire('w1', 'hidden', 'light', 'outlet'),
            wire('w2', 'hidden', 'outlet', 'fan'),
            wire('w3', 'shown', 'panel', 'fan'),
          ],
          control_links: [makeControlLink({ switch_id: 'switch', target_id: 'light' })],
          active_tool: 'select',
          active_mode: 'electrical',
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
    await pickTool('select')
  })

  afterEach(() => {
    wrapper.unmount()
  })

  function canvas() {
    return wrapper.findComponent(ViewportCanvas)
  }

  async function hideDevices(circuitId = 'hidden'): Promise<void> {
    useLayersStore().setCircuitAxisVisible(circuitId, 'devices', false)
    await flushPromises()
  }

  async function pickTool(tool: ToolId): Promise<void> {
    wrapper.findComponent(ToolRail).vm.$emit('select', tool)
    await flushPromises()
  }

  async function drag(from: Point, to: Point, modifiers = PLAIN): Promise<void> {
    canvas().vm.$emit('canvas-press', from, modifiers)
    canvas().vm.$emit('cursor-move', to)
    canvas().vm.$emit('canvas-release', to)
    await flushPromises()
  }

  async function click(point: Point): Promise<void> {
    canvas().vm.$emit('cursor-move', point)
    await drag(point, point)
  }

  async function selectDevices(...ids: string[]): Promise<void> {
    useEditorStore().select(ids.map((id) => ({ kind: 'device', id })))
    await flushPromises()
  }

  async function press(key: string): Promise<void> {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    await flushPromises()
  }

  function selected(): string[] {
    return [...useEditorStore().selectedDeviceIds]
  }

  function devices(): readonly Device[] {
    return useEditorStore().document?.devices ?? []
  }

  function wires(): readonly Wire[] {
    return useEditorStore().document?.wires ?? []
  }

  function arcs(): number {
    return wrapper.findAll('g[aria-label="Control links"] path').length
  }

  it('takes no click and no selection band', async () => {
    await click(LIGHT_AT)
    expect(selected()).toEqual(['light'])

    await hideDevices()
    await click(LIGHT_AT)
    expect(selected()).toEqual([])
    await drag({ x: 60, y: 160 }, { x: 440, y: 240 })
    expect(selected()).toEqual(['switch', 'fan'])
  })

  it('is neither dragged nor duplicated by a Ctrl-drag', async () => {
    await hideDevices()
    const before = devices()

    await drag(LIGHT_AT, EMPTY_AT)
    await drag(LIGHT_AT, EMPTY_AT, CTRL)

    expect(devices()).toEqual(before)
  })

  it('leaves the selection when hidden, with its arcs, so keys spare it', async () => {
    await selectDevices('light', 'fan')
    expect(arcs()).toBe(1)

    await hideDevices()
    expect(selected()).toEqual(['fan'])
    expect(arcs()).toBe(0)

    await press('ArrowRight')
    expect(devices().find((device) => device.id === 'light')?.position).toEqual(LIGHT_AT)
    expect(devices().find((device) => device.id === 'fan')?.position).not.toEqual(FAN_AT)
  })

  it('stays selectable while another of its circuits shows it', async () => {
    await hideDevices()
    await click(FAN_AT)
    expect(selected()).toEqual(['fan'])

    await hideDevices('shown')
    expect(selected()).toEqual([])
  })

  it('leaves the selection when an edit hides it, and can be picked again once undone', async () => {
    const store = useEditorStore()
    await hideDevices()
    await selectDevices('fan')

    store.mutate({ type: 'removeWire', wireId: 'w3' })
    await flushPromises()
    expect(selected()).toEqual([])
    await click(FAN_AT)
    expect(selected()).toEqual([])

    store.undo()
    await flushPromises()
    await click(FAN_AT)
    expect(selected()).toEqual(['fan'])
  })

  it('stays selected through an edit that hides it only between two of its steps', async () => {
    const store = useEditorStore()
    await hideDevices('shown')
    store.mutate({ type: 'removeWire', wireId: 'w2' })
    store.mutate({ type: 'removeWire', wireId: 'w3' })
    store.beginTransaction()
    store.mutate({ type: 'addWire', wire: wire('first', 'shown', 'panel', 'fan') })
    store.mutate({ type: 'removeWire', wireId: 'first' })
    store.commitTransaction()
    await flushPromises()
    await selectDevices('fan')

    store.undo()
    store.redo()
    await flushPromises()

    expect(selected()).toEqual(['fan'])
  })

  it('leaves a device just placed selected, and one placed over a hidden device too', async () => {
    useEditorStore().setActiveCircuit('hidden')
    await hideDevices()
    await pickTool('device')
    wrapper.findComponent(EditorSidePanel).vm.$emit('arm-device', 'ceiling_light')

    for (const at of [EMPTY_AT, LIGHT_AT]) {
      const known = new Set(devices().map((device) => device.id))
      await click(at)
      const placed = devices().filter((device) => !known.has(device.id))
      expect(placed).toHaveLength(1)
      expect(selected()).toEqual([placed[0].id])
    }
  })

  it('is no wire end, but a chain goes on from a device its new wire hides', async () => {
    useEditorStore().setActiveCircuit('hidden')
    await hideDevices()
    await pickTool('wire')
    const before = wires().length

    for (const at of [LIGHT_AT, PANEL_AT, OUTLET_AT, SWITCH_AT, PANEL_AT]) await click(at)

    expect(wires().slice(before)).toMatchObject([
      { from_device_id: 'panel', to_device_id: 'switch' },
      { from_device_id: 'switch', to_device_id: 'panel' },
    ])
  })

  it('cannot be picked as a control-link target, and a hidden switch cancels the pick', async () => {
    const panel = wrapper.findComponent(EditorSidePanel)
    const links = () => useEditorStore().document?.control_links ?? []
    await hideDevices()
    await selectDevices('switch')
    panel.vm.$emit('arm-control-link', 'switch')
    await click(OUTLET_AT)
    expect(links()).toHaveLength(1)
    expect(panel.props('armedControlLinkSwitchId')).toBe('switch')

    useEditorStore().mutate({ type: 'addWire', wire: wire('w4', 'hidden', 'panel', 'switch') })
    await flushPromises()
    expect(panel.props('armedControlLinkSwitchId')).toBeNull()
  })
})
