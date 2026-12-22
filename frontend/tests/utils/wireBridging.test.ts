import { describe, expect, it } from 'vitest'

import { planWireBridges } from '@/utils/wireBridging'
import { makeWire } from '../helpers/planFactory'

function ids(): () => string {
  let n = 0
  return () => `new-${++n}`
}

describe('planWireBridges', () => {
  it('bridges the two neighbours of a pass-through device with the outer control points', () => {
    const wires = [
      makeWire({
        id: 'in',
        from_device_id: 'a',
        to_device_id: 'mid',
        control_points: [
          { x: 1, y: 1 },
          { x: 2, y: 2 },
        ],
      }),
      makeWire({
        id: 'out',
        from_device_id: 'mid',
        to_device_id: 'b',
        control_points: [
          { x: 3, y: 3 },
          { x: 4, y: 4 },
        ],
      }),
    ]

    expect(planWireBridges(wires, ['mid'], ids())).toEqual([
      {
        id: 'new-1',
        circuit_id: 'circuit-1',
        from_device_id: 'a',
        to_device_id: 'b',
        control_points: [
          { x: 1, y: 1 },
          { x: 4, y: 4 },
        ],
      },
    ])
  })

  it('bridges each circuit on its own', () => {
    const wires = [
      makeWire({ id: '1', circuit_id: 'c1', from_device_id: 'a', to_device_id: 'mid' }),
      makeWire({ id: '2', circuit_id: 'c1', from_device_id: 'mid', to_device_id: 'b' }),
      makeWire({ id: '3', circuit_id: 'c2', from_device_id: 'x', to_device_id: 'mid' }),
    ]

    const bridges = planWireBridges(wires, ['mid'], ids())

    expect(bridges.map((w) => [w.circuit_id, w.from_device_id, w.to_device_id])).toEqual([
      ['c1', 'a', 'b'],
    ])
  })

  it('bridges nothing for a device at the end of a run', () => {
    const wires = [makeWire({ from_device_id: 'a', to_device_id: 'end' })]

    expect(planWireBridges(wires, ['end'], ids())).toEqual([])
  })

  it('joins every other neighbour to the one nearest the source when three or more meet', () => {
    const wires = [
      makeWire({ id: '1', from_device_id: 'src', to_device_id: 'hub' }),
      makeWire({ id: '2', from_device_id: 'hub', to_device_id: 'b' }),
      makeWire({ id: '3', from_device_id: 'hub', to_device_id: 'c' }),
    ]

    const bridges = planWireBridges(wires, ['hub'], ids())

    expect(bridges.map((w) => [w.from_device_id, w.to_device_id])).toEqual([
      ['src', 'b'],
      ['src', 'c'],
    ])
  })

  it('skips neighbours already joined to the hub on that circuit', () => {
    const wires = [
      makeWire({ id: '1', from_device_id: 'a', to_device_id: 'mid' }),
      makeWire({ id: '2', from_device_id: 'mid', to_device_id: 'b' }),
      makeWire({ id: '3', from_device_id: 'b', to_device_id: 'a' }),
    ]

    expect(planWireBridges(wires, ['mid'], ids())).toEqual([])
  })

  it('falls back to the auto-curve when the old curves are not the usual two points', () => {
    const wires = [
      makeWire({ id: '1', from_device_id: 'a', to_device_id: 'mid', control_points: [] }),
      makeWire({ id: '2', from_device_id: 'mid', to_device_id: 'b', control_points: [] }),
    ]
    const positions: Record<string, { x: number; y: number }> = {
      a: { x: 0, y: 0 },
      b: { x: 30, y: 0 },
    }

    const [bridge] = planWireBridges(wires, ['mid'], ids(), (id) => positions[id] ?? null)

    expect(bridge.control_points).toHaveLength(2)
  })

  it.each([[['m1', 'm2', 'm3']], [['m3', 'm1', 'm2']], [['m2', 'm3', 'm1']]])(
    'bridges across a chain of removed devices, whatever their order (%j)',
    (removed) => {
      const wires = [
        makeWire({ id: '1', from_device_id: 'a', to_device_id: 'm1' }),
        makeWire({ id: '2', from_device_id: 'm1', to_device_id: 'm2' }),
        makeWire({ id: '3', from_device_id: 'm2', to_device_id: 'm3' }),
        makeWire({ id: '4', from_device_id: 'm3', to_device_id: 'b' }),
      ]

      const bridges = planWireBridges(wires, removed, ids())

      expect(bridges.map((w) => [w.id, w.from_device_id, w.to_device_id])).toEqual([
        ['new-1', 'a', 'b'],
      ])
    },
  )

  it('keeps every neighbour of a removed cluster connected, using no more ids than wires', () => {
    const wires = [
      makeWire({ id: '1', from_device_id: 'src', to_device_id: 'm1' }),
      makeWire({ id: '2', from_device_id: 'm1', to_device_id: 'b' }),
      makeWire({ id: '3', from_device_id: 'm1', to_device_id: 'm2' }),
      makeWire({ id: '4', from_device_id: 'm2', to_device_id: 'c' }),
      makeWire({ id: '5', from_device_id: 'm2', to_device_id: 'd' }),
    ]
    const newId = ids()

    const bridges = planWireBridges(wires, ['m1', 'm2'], newId)

    expect(bridges.map((w) => [w.from_device_id, w.to_device_id]).sort()).toEqual([
      ['src', 'b'],
      ['src', 'c'],
      ['src', 'd'],
    ])
    expect(newId()).toBe('new-4')
  })
})
