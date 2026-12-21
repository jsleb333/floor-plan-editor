import { describe, expect, it } from 'vitest'

import { executeCommand } from '@/engine/planEngine'
import { wireCircuitRefusal } from '@/engine/wireCircuits'
import { planWireBridges } from '@/utils/wireBridging'
import { makeCircuit, makeDevice, makeDocument, makeWire } from '../helpers/planFactory'

const devices = [
  makeDevice({ id: 'a', type: 'outlet', attachment: null }),
  makeDevice({ id: 'b', type: 'outlet', attachment: null }),
  makeDevice({ id: 'c', type: 'outlet', attachment: null }),
  makeDevice({ id: 'panel', type: 'panel', attachment: null }),
  makeDevice({ id: 'jack', type: 'network_jack', attachment: null }),
]
const circuits = [
  makeCircuit({ id: 'c1', name: 'Kitchen' }),
  makeCircuit({ id: 'c2', name: 'Bedroom' }),
  makeCircuit({ id: 'net', name: 'Data', kind: 'data' }),
  makeCircuit({ id: 'net2', name: 'Data 2', kind: 'data' }),
]

function documentWith(
  wires = [makeWire({ id: 'w1', circuit_id: 'c1', from_device_id: 'a', to_device_id: 'b' })],
) {
  return makeDocument({ devices, circuits, wires })
}

describe('wireCircuitRefusal', () => {
  it('refuses a wire that puts a device on a second power circuit', () => {
    const wire = makeWire({ id: 'w2', circuit_id: 'c2', from_device_id: 'b', to_device_id: 'c' })
    expect(wireCircuitRefusal(documentWith(), wire)).toContain('"Kitchen"')
  })

  it('allows a second wire on the same circuit', () => {
    const wire = makeWire({ id: 'w2', circuit_id: 'c1', from_device_id: 'b', to_device_id: 'c' })
    expect(wireCircuitRefusal(documentWith(), wire)).toBeNull()
  })

  it('exempts sources, which feed many circuits', () => {
    const doc = documentWith([
      makeWire({ id: 'w1', circuit_id: 'c1', from_device_id: 'panel', to_device_id: 'a' }),
    ])
    const wire = makeWire({
      id: 'w2',
      circuit_id: 'c2',
      from_device_id: 'panel',
      to_device_id: 'b',
    })
    expect(wireCircuitRefusal(doc, wire)).toBeNull()
  })

  it('lets a device be on one power and one pseudo-circuit, but not two of a class', () => {
    const doc = documentWith([
      makeWire({ id: 'w1', circuit_id: 'c1', from_device_id: 'a', to_device_id: 'b' }),
      makeWire({ id: 'w3', circuit_id: 'net', from_device_id: 'jack', to_device_id: 'a' }),
    ])
    const power = makeWire({
      id: 'w4',
      circuit_id: 'c1',
      from_device_id: 'jack',
      to_device_id: 'b',
    })
    const second = makeWire({
      id: 'w5',
      circuit_id: 'net2',
      from_device_id: 'jack',
      to_device_id: 'c',
    })
    expect(wireCircuitRefusal(doc, power)).toBeNull()
    expect(wireCircuitRefusal(doc, second)).toContain('data/low-voltage')
  })
})

describe('executeCommand wire edits', () => {
  it('refuses addWire and reports why, leaving the document untouched', () => {
    const doc = documentWith()
    const wire = makeWire({ id: 'w2', circuit_id: 'c2', from_device_id: 'b', to_device_id: 'c' })
    const result = executeCommand(doc, { type: 'addWire', wire })
    expect(result.document).toBe(doc)
    expect(result.applied).toEqual([])
    expect(result.refusals).toHaveLength(1)
  })

  it('refuses updateWire that moves a wire onto a device of another circuit', () => {
    const doc = documentWith([
      makeWire({ id: 'w1', circuit_id: 'c1', from_device_id: 'a', to_device_id: 'b' }),
      makeWire({ id: 'w2', circuit_id: 'c2', from_device_id: 'c', to_device_id: 'panel' }),
    ])
    const wire = makeWire({
      id: 'w2',
      circuit_id: 'c2',
      from_device_id: 'a',
      to_device_id: 'panel',
    })
    expect(executeCommand(doc, { type: 'updateWire', wireId: 'w2', wire }).refusals).toHaveLength(1)
  })

  it('keeps legacy multi-circuit plans editable: reshaping a wire is never refused', () => {
    const legacy = documentWith([
      makeWire({ id: 'w1', circuit_id: 'c1', from_device_id: 'a', to_device_id: 'b' }),
      makeWire({ id: 'w2', circuit_id: 'c2', from_device_id: 'b', to_device_id: 'c' }),
    ])
    const wire = makeWire({
      id: 'w2',
      circuit_id: 'c2',
      from_device_id: 'b',
      to_device_id: 'c',
      control_points: [
        { x: 1, y: 2 },
        { x: 3, y: 4 },
      ],
    })
    const result = executeCommand(legacy, { type: 'updateWire', wireId: 'w2', wire })
    expect(result.refusals).toEqual([])
    expect(result.document.wires[1].control_points).toEqual(wire.control_points)
  })

  it('reconnect bridges stay on their own circuit, so deleting a device never refuses', () => {
    const doc = documentWith([
      makeWire({ id: 'w1', circuit_id: 'c1', from_device_id: 'a', to_device_id: 'b' }),
      makeWire({ id: 'w2', circuit_id: 'c1', from_device_id: 'b', to_device_id: 'c' }),
    ])
    const bridges = planWireBridges(doc.wires, 'b', () => 'bridge')
    expect(bridges.map((wire) => wire.circuit_id)).toEqual(['c1'])
    const result = executeCommand(doc, {
      type: 'removeDevice',
      deviceId: 'b',
      wires: 'reconnect',
      bridgeWireIds: ['bridge'],
    })
    expect(result.refusals).toEqual([])
    expect(result.document.wires.map((wire) => wire.id)).toEqual(['bridge'])
  })
})
