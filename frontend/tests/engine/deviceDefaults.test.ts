import { describe, expect, it } from 'vitest'

import { effectiveDeviceLoad } from '@/devices/catalog'
import { applyCommand } from '@/engine/commands'
import type { EditorCommand } from '@/engine/commands'
import { devicesAtOtherLoads } from '@/engine/deviceDefaults'
import { executeCommand } from '@/engine/planEngine'
import type { EngineResult } from '@/engine/planEngine'
import type { PlanDocument } from '@/types/plan'
import { validatePlan } from '@/utils/circuits'
import { makeCircuit, makeDevice, makeDocument, makeWire } from '../helpers/planFactory'

/** A 240 V circuit feeding two baseboards on the default load and one set to 1500 W by hand. */
function heatedPlan(overrides: Partial<PlanDocument> = {}): PlanDocument {
  return makeDocument({
    circuits: [makeCircuit({ id: 'heat', voltage_v: 240, breaker_a: 30 })],
    devices: [
      makeDevice({ id: 'panel', type: 'panel' }),
      makeDevice({ id: 'a', type: 'baseboard_heater', load_w: null }),
      makeDevice({ id: 'b', type: 'baseboard_heater', load_w: null }),
      makeDevice({ id: 'big', type: 'baseboard_heater', load_w: 1500 }),
      makeDevice({ id: 'light', type: 'ceiling_light', load_w: null }),
    ],
    wires: ['a', 'b', 'big', 'light'].map((id) =>
      makeWire({ id: `w-${id}`, circuit_id: 'heat', from_device_id: 'panel', to_device_id: id }),
    ),
    ...overrides,
  })
}

function setDefault(loadW: number | null): EditorCommand {
  return { type: 'setDeviceDefaultLoad', deviceType: 'baseboard_heater', loadW }
}

function loadOf(document: PlanDocument, id: string): number {
  const device = document.devices.find((candidate) => candidate.id === id)
  if (!device) throw new Error(`No device ${id}`)
  return effectiveDeviceLoad(device, document.catalog_defaults)
}

function circuitLoad(document: PlanDocument): number {
  return validatePlan(document).circuits[0].load_w
}

function revert(result: EngineResult): PlanDocument {
  return result.applied.reduceRight(
    (document, { inverse }) => (inverse ? applyCommand(document, inverse) : document),
    result.document,
  )
}

describe('setDeviceDefaultLoad (spec §5.9 tier 2)', () => {
  it('changes what a new device draws, and no load already on the plan', () => {
    const before = heatedPlan()

    const { document } = executeCommand(before, setDefault(750))
    const placed = executeCommand(document, {
      type: 'addDevice',
      device: makeDevice({ id: 'new', type: 'baseboard_heater', load_w: null }),
    }).document

    expect(loadOf(placed, 'new')).toBe(750)
    expect(['a', 'b', 'big'].map((id) => loadOf(placed, id))).toEqual([1000, 1000, 1500])
    expect(circuitLoad(document)).toBe(circuitLoad(before))
  })

  it('leaves devices of other types untouched', () => {
    const before = heatedPlan()

    const { document } = executeCommand(before, setDefault(750))

    expect(document.devices.find((device) => device.id === 'light')).toEqual(
      before.devices.find((device) => device.id === 'light'),
    )
  })

  it('resets to the catalog default without changing the loads placed under the plan default', () => {
    const before = heatedPlan({ catalog_defaults: { baseboard_heater: 750, outlet: 200 } })

    const { document } = executeCommand(before, setDefault(null))

    expect(document.catalog_defaults).toEqual({ outlet: 200 })
    expect(circuitLoad(document)).toBe(circuitLoad(before))
    expect(loadOf(document, 'a')).toBe(750)
  })

  it('stores no plan default equal to the catalog one', () => {
    const before = heatedPlan({ catalog_defaults: { baseboard_heater: 750 } })

    expect(executeCommand(before, setDefault(1000)).document.catalog_defaults).toEqual({})
  })

  it.each([
    ['the current plan default', { baseboard_heater: 750 }, 750],
    ['the catalog default when the plan has none', {}, 1000],
    ['a reset when the plan has none', {}, null],
  ])('applies nothing for %s', (_case, catalog_defaults, loadW) => {
    const result = executeCommand(heatedPlan({ catalog_defaults }), setDefault(loadW))

    expect(result.applied).toEqual([])
    expect(result.refusals).toEqual([])
  })

  it('is reverted exactly by its inverses', () => {
    const before = heatedPlan({ catalog_defaults: { baseboard_heater: 750 } })

    expect(revert(executeCommand(before, setDefault(500)))).toEqual(before)
    expect(revert(executeCommand(before, setDefault(null)))).toEqual(before)
  })

  it('accepts zero', () => {
    const { document } = executeCommand(heatedPlan(), setDefault(0))

    expect(document.catalog_defaults).toEqual({ baseboard_heater: 0 })
  })

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('refuses a load of %d', (loadW) => {
    const before = heatedPlan()

    const result = executeCommand(before, setDefault(loadW))

    expect(result.document).toBe(before)
    expect(result.refusals).toHaveLength(1)
  })

  it.each(['panel', 'feed_up', 'switch', 'network_jack'] as const)(
    'refuses a default for a %s, which draws nothing, but still clears a stored one',
    (deviceType) => {
      const before = heatedPlan({ catalog_defaults: { [deviceType]: 40 } })

      const refused = executeCommand(before, {
        type: 'setDeviceDefaultLoad',
        deviceType,
        loadW: 100,
      })
      const cleared = executeCommand(before, {
        type: 'setDeviceDefaultLoad',
        deviceType,
        loadW: null,
      })

      expect(refused.document).toBe(before)
      expect(refused.refusals).toHaveLength(1)
      expect(cleared.document.catalog_defaults).toEqual({})
    },
  )
})

describe('applyDeviceDefaultLoad (spec §5.9 tier 2, "apply to existing")', () => {
  /** The heated plan once its baseboard default went from 1000 W to 750 W. */
  function changedPlan(): PlanDocument {
    return executeCommand(heatedPlan(), setDefault(750)).document
  }

  it('moves the devices at the given load to the default, and only those', () => {
    const { document } = executeCommand(changedPlan(), {
      type: 'applyDeviceDefaultLoad',
      deviceType: 'baseboard_heater',
      fromLoadW: 1000,
    })

    expect(['a', 'b', 'big'].map((id) => loadOf(document, id))).toEqual([750, 750, 1500])
    expect(circuitLoad(document)).toBe(750 + 750 + 1500 + 15)
  })

  it('moves every device of the type, hand-set ones included, when given no load', () => {
    const before = changedPlan()

    const result = executeCommand(before, {
      type: 'applyDeviceDefaultLoad',
      deviceType: 'baseboard_heater',
    })

    expect(['a', 'b', 'big'].map((id) => loadOf(result.document, id))).toEqual([750, 750, 750])
    expect(loadOf(result.document, 'light')).toBe(15)
    expect(revert(result)).toEqual(before)
  })

  it('does not make the devices follow a later change', () => {
    const applied = executeCommand(changedPlan(), {
      type: 'applyDeviceDefaultLoad',
      deviceType: 'baseboard_heater',
    }).document

    const { document } = executeCommand(applied, setDefault(500))

    expect(circuitLoad(document)).toBe(circuitLoad(applied))
  })

  it('applies nothing when every device already draws the default', () => {
    const result = executeCommand(changedPlan(), {
      type: 'applyDeviceDefaultLoad',
      deviceType: 'ceiling_light',
    })

    expect(result.applied).toEqual([])
  })
})

describe('devicesAtOtherLoads', () => {
  it('counts the devices of a type by load, leaving out those at the default', () => {
    const document = executeCommand(heatedPlan(), setDefault(750)).document

    expect(devicesAtOtherLoads(document, 'baseboard_heater')).toEqual([
      { loadW: 1000, count: 2 },
      { loadW: 1500, count: 1 },
    ])
    expect(devicesAtOtherLoads(document, 'ceiling_light')).toEqual([])
  })
})
