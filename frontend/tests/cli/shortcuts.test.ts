import { describe, expect, it } from 'vitest'

import type { EditorCommand } from '@/engine/commands'
import type { Device, Opening, PlanDocument, Wall, Wire } from '@/types/plan'
import { CIRCUIT_PALETTE } from '@/utils/circuits'
import {
  autoCurveControlPoints,
  DEFAULT_DOOR_WIDTH_IN,
  pointInPolygon,
  wireEndpoint,
  deviceWorldPlacement,
} from '@/utils/geometry'

import {
  buildCircuit,
  buildDevice,
  buildOpening,
  buildWall,
  buildWires,
  resolveFace,
} from '../../cli/shortcuts'
import type { DeviceOptions } from '../../cli/shortcuts'
import { makeCircuit, makeDevice, makeDocument, makeWall } from '../helpers/planFactory'

/** A 120" x 96" room drawn clockwise on screen (right, then down). */
const ROOM_CORNERS = [
  { x: 0, y: 0 },
  { x: 120, y: 0 },
  { x: 120, y: 96 },
  { x: 0, y: 96 },
]

function roomWall(clockwise = true): Wall {
  return makeWall({
    id: 'room',
    closed: true,
    vertices: clockwise ? ROOM_CORNERS : [...ROOM_CORNERS].reverse(),
  })
}

function only<T extends EditorCommand['type']>(
  commands: readonly EditorCommand[],
  type: T,
): Extract<EditorCommand, { type: T }> {
  const [command] = commands
  if (commands.length !== 1 || command.type !== type) throw new Error(`expected one ${type}`)
  return command as Extract<EditorCommand, { type: T }>
}

function wiresOf(commands: readonly EditorCommand[]): Wire[] {
  return commands.flatMap((command) => (command.type === 'addWire' ? [command.wire] : []))
}

function deviceOptions(overrides: Partial<DeviceOptions>): DeviceOptions {
  return {
    type: 'outlet',
    wallId: null,
    segmentIndex: 0,
    atIn: null,
    side: null,
    position: null,
    label: null,
    loadW: null,
    id: null,
    ...overrides,
  }
}

describe('resolveFace', () => {
  it('finds the inside of a closed wall whichever way it was drawn', () => {
    expect(resolveFace(roomWall(true), 'inside')).toBe('right')
    expect(resolveFace(roomWall(false), 'inside')).toBe('left')
    expect(resolveFace(roomWall(true), 'outside')).toBe('left')
  })

  it('refuses inside and outside on an open wall, which has neither', () => {
    expect(() => resolveFace(makeWall(), 'inside')).toThrow(/open, so it has no inside/)
    expect(resolveFace(makeWall(), 'right')).toBe('right')
  })
})

describe('buildWall', () => {
  const options = {
    points: ROOM_CORNERS,
    closed: true,
    thicknessIn: null,
    reference: null,
    color: null,
    id: 'w',
  }

  it('takes the exterior preset first, then the interior one once a room is closed', () => {
    const first = only(buildWall(makeDocument(), options).commands, 'addWall')
    const next = only(
      buildWall(makeDocument({ walls: [roomWall()] }), { ...options, closed: false }).commands,
      'addWall',
    )

    expect(first.wall.thickness_in).toBe(12)
    expect(next.wall.thickness_in).toBe(3.5)
    expect(first.wall).toMatchObject({ reference: 'center', locked_segments: [], color: null })
  })

  it('refuses too few points, a taken id and an unknown reference', () => {
    expect(() =>
      buildWall(makeDocument(), { ...options, points: ROOM_CORNERS.slice(0, 2) }),
    ).toThrow(/closed wall needs at least 3 points/)
    expect(() => buildWall(makeDocument({ walls: [makeWall({ id: 'w' })] }), options)).toThrow(
      /already taken/,
    )
    expect(() => buildWall(makeDocument(), { ...options, reference: 'middle' })).toThrow(
      /--reference must be one of center, left, right/,
    )
  })
})

describe('buildOpening', () => {
  const document = makeDocument({ walls: [roomWall()] })
  const door = {
    kind: 'door',
    wallId: 'room',
    segmentIndex: 0,
    atIn: 60,
    widthIn: null,
    style: null,
    hinge: null,
    swing: null,
    id: 'd',
  }

  it('places a door like the tool: default width, swinging into the room', () => {
    const { opening } = only(buildOpening(document, door).commands, 'addOpening')

    expect(opening).toMatchObject<Partial<Opening>>({
      width_in: DEFAULT_DOOR_WIDTH_IN,
      t: 60,
      style: 'swing',
      hinge: 'left',
      // Inside a clockwise room is right of travel, which a door stores as 'out'.
      swing: 'out',
    })
  })

  it('keeps the whole opening on its segment', () => {
    const { opening } = only(buildOpening(document, { ...door, atIn: 2 }).commands, 'addOpening')

    expect(opening.t).toBe(DEFAULT_DOOR_WIDTH_IN / 2)
  })

  it('names the segments a wall has when given one it lacks', () => {
    expect(() => buildOpening(document, { ...door, segmentIndex: 4 })).toThrow(
      /segments 0 to 3; there is no segment 4/,
    )
  })
})

describe('buildDevice', () => {
  const document = makeDocument({ walls: [roomWall()] })

  it('puts a wall device on the inside face of a room by default', () => {
    const { device } = only(
      buildDevice(document, deviceOptions({ wallId: 'room', atIn: 40 })).commands,
      'addDevice',
    )

    expect(device.attachment).toEqual({ wall_id: 'room', segment_index: 0, t: 40, side: 'right' })
    const placed = deviceWorldPlacement(device, document.walls)
    expect(placed && pointInPolygon(placed.position, ROOM_CORNERS)).toBe(true)
  })

  it('leaves load and footprint to the catalog, as the device tool does', () => {
    const { device } = only(
      buildDevice(document, deviceOptions({ wallId: 'room', atIn: 40 })).commands,
      'addDevice',
    )

    expect(device).toMatchObject<Partial<Device>>({
      rotation_deg: 0,
      load_w: null,
      length_in: null,
      depth_in: null,
      notes: null,
      position: null,
    })
  })

  it('asks for what each mount needs', () => {
    expect(() => buildDevice(document, deviceOptions({}))).toThrow(/mounts on a wall/)
    expect(() => buildDevice(document, deviceOptions({ type: 'ceiling_light' }))).toThrow(
      /--position/,
    )
    expect(() => buildDevice(document, deviceOptions({ type: 'toaster' }))).toThrow(
      /--type must be one of .*outlet/,
    )
  })
})

describe('buildCircuit', () => {
  const blank = { name: null, breakerA: null, voltageV: null, kind: null, color: null, id: 'c2' }

  it('creates the circuit the panel would: next name and next free colour', () => {
    const document = makeDocument({ circuits: [makeCircuit({ color: CIRCUIT_PALETTE[0] })] })

    const { circuit } = only(buildCircuit(document, blank).commands, 'addCircuit')

    expect(circuit).toEqual({
      id: 'c2',
      name: 'Circuit 2',
      color: CIRCUIT_PALETTE[1],
      breaker_a: 15,
      voltage_v: 120,
      kind: 'power',
    })
  })

  it('refuses a colour another circuit uses, and a voltage it does not know', () => {
    const document = makeDocument({ circuits: [makeCircuit({ name: 'Heat', color: '#dc2626' })] })

    expect(() => buildCircuit(document, { ...blank, color: '#DC2626' })).toThrow(
      /"Heat" already uses/,
    )
    expect(() => buildCircuit(document, { ...blank, voltageV: 999 })).toThrow(
      /--voltage must be one of 120, 240/,
    )
  })
})

describe('buildWires', () => {
  function wiringDocument(circuitCount = 1): PlanDocument {
    return makeDocument({
      walls: [roomWall()],
      devices: ['a', 'b', 'c'].map((id, index) =>
        makeDevice({
          id,
          attachment: { wall_id: 'room', segment_index: 0, t: 20 + index * 30, side: 'right' },
        }),
      ),
      circuits: Array.from({ length: circuitCount }, (_, index) =>
        makeCircuit({ id: `c${index}`, name: `Circuit ${index}` }),
      ),
    })
  }

  it('daisy-chains the devices with the wire tool curve, on the only circuit', () => {
    const document = wiringDocument()

    const built = buildWires(document, { circuit: null, deviceIds: ['a', 'b', 'c'] })

    const wires = wiresOf(built.commands)
    expect(wires.map((wire) => [wire.from_device_id, wire.to_device_id])).toEqual([
      ['a', 'b'],
      ['b', 'c'],
    ])
    const endpoint = (id: string) =>
      wireEndpoint(
        document.devices.find((device) => device.id === id),
        document.walls,
      )
    const [from, to] = [endpoint('a'), endpoint('b')]
    if (!from || !to) throw new Error('unresolved endpoint')
    expect(wires[0].control_points).toEqual(autoCurveControlPoints(from, to))
    expect(wires.every((wire) => wire.circuit_id === 'c0')).toBe(true)
  })

  it('needs the circuit named when there are several, and finds it by name', () => {
    const document = wiringDocument(2)

    expect(() => buildWires(document, { circuit: null, deviceIds: ['a', 'b'] })).toThrow(
      /several circuits/,
    )
    const built = buildWires(document, { circuit: 'Circuit 1', deviceIds: ['a', 'b'] })
    expect(wiresOf(built.commands)[0].circuit_id).toBe('c1')
  })

  it('refuses an unknown device and a wire to itself', () => {
    const document = wiringDocument()

    expect(() => buildWires(document, { circuit: null, deviceIds: ['a', 'z'] })).toThrow(
      /No device "z"/,
    )
    expect(() => buildWires(document, { circuit: null, deviceIds: ['a', 'a'] })).toThrow(
      /to itself/,
    )
  })
})
