import { mount } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import DeviceDefaultsPanel from '@/components/editor/DeviceDefaultsPanel.vue'
import { useEditorStore } from '@/stores/editor'
import { usePreferencesStore } from '@/stores/preferences'
import type { PlanDocument } from '@/types/plan'
import { validatePlan } from '@/utils/circuits'
import { makeCircuit, makeDevice, makeDocument, makeWire } from '../helpers/planFactory'

const BASEBOARD = 'input[aria-label="Default load of Baseboard heater in watts"]'
const RESET = 'button[aria-label="Reset Baseboard heater to the catalog default, 1000 W"]'

/** Two baseboards on the default load and one set to 1500 W by hand, all on one circuit. */
function mountPanel(overrides: Partial<PlanDocument> = {}): VueWrapper {
  useEditorStore().document = makeDocument({
    circuits: [makeCircuit({ id: 'heat', voltage_v: 240 })],
    devices: [
      makeDevice({ id: 'panel', type: 'panel' }),
      makeDevice({ id: 'a', type: 'baseboard_heater' }),
      makeDevice({ id: 'b', type: 'baseboard_heater' }),
      makeDevice({ id: 'big', type: 'baseboard_heater', load_w: 1500 }),
    ],
    wires: ['a', 'b', 'big'].map((id) =>
      makeWire({ id: `w-${id}`, circuit_id: 'heat', from_device_id: 'panel', to_device_id: id }),
    ),
    ...overrides,
  })
  return mount(DeviceDefaultsPanel, { attachTo: document.body })
}

function currentDocument(): PlanDocument {
  const current = useEditorStore().document
  if (!current) throw new Error('No open plan')
  return current
}

function circuitLoad(): number {
  return validatePlan(currentDocument()).circuits[0].load_w
}

function valueOf(wrapper: VueWrapper): string {
  return wrapper.get<HTMLInputElement>(BASEBOARD).element.value
}

async function typeLoad(wrapper: VueWrapper, text: string): Promise<void> {
  const input = wrapper.get(BASEBOARD)
  await input.setValue(text)
  await input.trigger('keydown', { key: 'Enter' })
  await input.trigger('blur')
}

function applyButtons(wrapper: VueWrapper): DOMWrapper<Element>[] {
  return wrapper.findAll('button[aria-label^="Apply"]')
}

describe('DeviceDefaultsPanel (spec §5.9 tier 2)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    setActivePinia(createPinia())
    document.body.innerHTML = ''
  })

  it('starts collapsed and remembers being opened', async () => {
    const wrapper = mountPanel()
    const details = wrapper.get<HTMLDetailsElement>('details')
    expect(details.element.open).toBe(false)

    details.element.open = true
    await details.trigger('toggle')

    expect(usePreferencesStore().isExpanded('device-defaults')).toBe(true)
  })

  it('offers the types that draw power, not sources, switches or data jacks', () => {
    const labels = mountPanel()
      .findAll('input')
      .map((input) => input.attributes('aria-label'))

    expect(labels).toContain('Default load of Outlet in watts')
    expect(labels).toContain('Default load of Water heater in watts')
    for (const label of ['Electrical panel', 'Feed from above', 'Switch', 'Network jack']) {
      expect(labels).not.toContain(`Default load of ${label} in watts`)
    }
  })

  it('changes the default as one undo step, leaving the circuit total alone', async () => {
    const wrapper = mountPanel()
    const store = useEditorStore()
    const before = currentDocument()

    await typeLoad(wrapper, '750')

    expect(currentDocument().catalog_defaults).toEqual({ baseboard_heater: 750 })
    expect(circuitLoad()).toBe(3500)

    store.undo()
    await wrapper.vm.$nextTick()
    expect(currentDocument()).toEqual(before)
    expect(store.canUndo).toBe(false)
    expect(valueOf(wrapper)).toBe('1000')
  })

  it('says how many devices each apply changes, and changes only those, in one undo step', async () => {
    const wrapper = mountPanel()
    await typeLoad(wrapper, '750')
    expect(applyButtons(wrapper).map((button) => button.text())).toEqual([
      '2 at 1000 W',
      '1 at 1500 W',
    ])

    await applyButtons(wrapper)[0].trigger('click')

    expect(circuitLoad()).toBe(750 + 750 + 1500)
    expect(applyButtons(wrapper).map((button) => button.text())).toEqual(['1 at 1500 W'])

    useEditorStore().undo()
    expect(circuitLoad()).toBe(3500)
    expect(currentDocument().catalog_defaults).toEqual({ baseboard_heater: 750 })
  })

  it.each([
    ['the reset button', (wrapper: VueWrapper) => wrapper.get(RESET).trigger('click')],
    ['a blank field', (wrapper: VueWrapper) => typeLoad(wrapper, '')],
  ])('returns to the catalog default from %s, keeping placed loads', async (_from, reset) => {
    const wrapper = mountPanel({ catalog_defaults: { baseboard_heater: 750 } })
    expect(valueOf(wrapper)).toBe('750')

    await reset(wrapper)

    expect(currentDocument().catalog_defaults).toEqual({})
    expect(valueOf(wrapper)).toBe('1000')
    expect(wrapper.find(RESET).exists()).toBe(false)
    expect(circuitLoad()).toBe(750 + 750 + 1500)
  })

  it('refuses a negative load and says so', async () => {
    const wrapper = mountPanel()

    await typeLoad(wrapper, '-5')

    expect(wrapper.get('[role="alert"]').text()).toBe('Enter 0 W or more.')
    expect(currentDocument().catalog_defaults).toEqual({})
    expect(useEditorStore().canUndo).toBe(false)
  })

  it('does not take unreadable text for a blank field', async () => {
    const wrapper = mountPanel({ catalog_defaults: { baseboard_heater: 750 } })
    Object.defineProperty(wrapper.get(BASEBOARD).element, 'validity', {
      value: { badInput: true },
    })

    await typeLoad(wrapper, '')

    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    expect(currentDocument().catalog_defaults).toEqual({ baseboard_heater: 750 })
  })

  it('adds no undo step for a field left as it was', async () => {
    const wrapper = mountPanel()

    await typeLoad(wrapper, '1000')
    await typeLoad(wrapper, '')

    expect(useEditorStore().canUndo).toBe(false)
    expect(valueOf(wrapper)).toBe('1000')
  })
})
