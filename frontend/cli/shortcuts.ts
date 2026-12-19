import { catalogEntry, DEVICE_TYPES } from '@/devices/catalog'
import type { EditorCommand } from '@/engine/commands'
import { DEFAULT_THICKNESS_PRESETS_IN } from '@/schema/planDocumentSchema'
import type {
  Circuit,
  Device,
  DeviceType,
  DoorStyle,
  Opening,
  PlanDocument,
  Point,
  Wall,
  WallSide,
  Wire,
} from '@/types/plan'
import {
  NEW_CIRCUIT_BREAKER_A,
  NEW_CIRCUIT_VOLTAGE_V,
  pickNextCircuitColor,
} from '@/utils/circuits'
import { isDoorStyle } from '@/utils/doorStyles'
import {
  autoCurveControlPoints,
  clampOpeningT,
  DEFAULT_DOOR_WIDTH_IN,
  DEFAULT_WINDOW_WIDTH_IN,
  signedArea,
  wallSegmentCount,
  wallSegmentSpan,
  wireEndpoint,
} from '@/utils/geometry'

import { CliError } from './io'

const WALL_REFERENCES = ['center', 'left', 'right'] as const
const OPENING_KINDS = ['door', 'window'] as const
const CIRCUIT_KINDS = ['power', 'data', 'low_voltage'] as const
const CIRCUIT_VOLTAGES = [120, 240] as const
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

/**
 * Which face of a wall, given either relative to the drawing direction
 * (`left`/`right`) or, on a closed wall, relative to the room (`inside`/`outside`).
 */
export type FaceChoice = WallSide | 'inside' | 'outside'
const FACE_CHOICES = ['left', 'right', 'inside', 'outside'] as const

/** One built element: the command that adds it and its id. */
export interface Built {
  commands: EditorCommand[]
  ids: string[]
}

/** Checks `value` is one of `allowed`, naming the option in the error. */
export function oneOf<T extends string | number>(
  option: string,
  value: string | number,
  allowed: readonly T[],
): T {
  const match = allowed.find((candidate) => String(candidate) === String(value))
  if (match === undefined) {
    throw new CliError(`--${option} must be one of ${allowed.join(', ')}; got "${value}".`)
  }
  return match
}

function newId(existing: readonly { id: string }[], requested: string | null): string {
  if (requested === null) return crypto.randomUUID()
  if (existing.some((element) => element.id === requested)) {
    throw new CliError(`The id "${requested}" is already taken.`)
  }
  return requested
}

function wallById(document: PlanDocument, wallId: string): Wall {
  const wall = document.walls.find((candidate) => candidate.id === wallId)
  if (!wall) throw new CliError(`No wall "${wallId}". Run \`plan show\` to see the walls.`)
  return wall
}

function segmentLength(wall: Wall, segmentIndex: number): number {
  const count = wallSegmentCount(wall)
  const span = wallSegmentSpan(wall, segmentIndex)
  if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || segmentIndex >= count || !span) {
    throw new CliError(
      `Wall "${wall.id}" has segments 0 to ${count - 1}; there is no segment ${segmentIndex}.`,
    )
  }
  return span.lengthIn
}

/**
 * The face `choice` names, as the left/right of the drawing direction that
 * devices (`side`) and doors (`swing`: `in` is left) store. `inside` and
 * `outside` only mean something on a closed wall.
 */
export function resolveFace(wall: Wall, choice: FaceChoice): WallSide {
  if (choice === 'left' || choice === 'right') return choice
  if (!wall.closed) {
    throw new CliError(
      `Wall "${wall.id}" is open, so it has no inside: give left or right of its drawing direction.`,
    )
  }
  // Walking a clockwise ring (on screen, y down), the left side is the outside.
  const leftIsOutside = signedArea(wall.vertices) > 0
  const wantsOutside = choice === 'outside'
  return wantsOutside === leftIsOutside ? 'left' : 'right'
}

export function parseFace(value: string): FaceChoice {
  return oneOf('side', value, FACE_CHOICES)
}

/** Options of `wall add`. */
export interface WallOptions {
  points: Point[]
  closed: boolean
  thicknessIn: number | null
  reference: string | null
  color: string | null
  id: string | null
}

/**
 * A new wall as the wall tool draws it. Without a thickness it takes the tool's
 * preset: the first (exterior) until the plan has a closed wall, the last
 * (interior) after. Joints are not given: the batch adopts the ones its
 * geometry implies, as the editor does when a gesture ends.
 */
export function buildWall(document: PlanDocument, options: WallOptions): Built {
  const minimum = options.closed ? 3 : 2
  if (options.points.length < minimum) {
    throw new CliError(
      `A${options.closed ? ' closed' : 'n open'} wall needs at least ${minimum} points.`,
    )
  }
  const presets =
    document.thickness_presets_in.length > 0
      ? document.thickness_presets_in
      : DEFAULT_THICKNESS_PRESETS_IN
  const hasClosedLoop = document.walls.some((wall) => wall.closed)
  const thicknessIn =
    options.thicknessIn ?? (hasClosedLoop ? presets[presets.length - 1] : presets[0])
  if (!(thicknessIn > 0)) throw new CliError('--thickness must be a positive number of inches.')
  if (options.color !== null && !HEX_COLOR.test(options.color)) {
    throw new CliError(`--color must be a hex colour like #1d4ed8; got "${options.color}".`)
  }
  const wall: Wall = {
    id: newId(document.walls, options.id),
    vertices: options.points.map((point) => ({ ...point })),
    thickness_in: thicknessIn,
    reference: oneOf('reference', options.reference ?? 'center', WALL_REFERENCES),
    closed: options.closed,
    locked_segments: [],
    color: options.color,
  }
  return { commands: [{ type: 'addWall', wall }], ids: [wall.id] }
}

/** Options of `opening add`. */
export interface OpeningOptions {
  kind: string
  wallId: string
  segmentIndex: number
  /** Where the opening's centre sits, in inches from the segment's start vertex. */
  atIn: number
  widthIn: number | null
  style: string | null
  hinge: string | null
  swing: FaceChoice | null
  id: string | null
}

/**
 * A new door or window as the opening tool places it: centred at `atIn` along
 * the segment, clamped so the whole opening stays on it. A door swings inside
 * by default on a closed wall, and toward the left of the drawing direction on
 * an open one; a window keeps the tool's fixed values.
 */
export function buildOpening(document: PlanDocument, options: OpeningOptions): Built {
  const kind = oneOf('kind', options.kind, OPENING_KINDS)
  const wall = wallById(document, options.wallId)
  const length = segmentLength(wall, options.segmentIndex)
  const widthIn =
    options.widthIn ?? (kind === 'door' ? DEFAULT_DOOR_WIDTH_IN : DEFAULT_WINDOW_WIDTH_IN)
  if (!(widthIn > 0)) throw new CliError('--width must be a positive number of inches.')
  const isDoor = kind === 'door'
  let style: DoorStyle = 'swing'
  if (isDoor && options.style !== null) {
    if (!isDoorStyle(options.style)) {
      throw new CliError(`--style "${options.style}" is not a door style.`)
    }
    style = options.style
  }
  const swingFace = isDoor
    ? resolveFace(wall, options.swing ?? (wall.closed ? 'inside' : 'left'))
    : 'left'
  const opening: Opening = {
    id: newId(document.openings, options.id),
    kind,
    wall_id: wall.id,
    segment_index: options.segmentIndex,
    t: clampOpeningT(options.atIn, widthIn, length),
    width_in: widthIn,
    style,
    hinge: isDoor ? oneOf('hinge', options.hinge ?? 'left', ['left', 'right'] as const) : 'left',
    swing: swingFace === 'left' ? 'in' : 'out',
  }
  return { commands: [{ type: 'addOpening', opening }], ids: [opening.id] }
}

/** Options of `device add`. */
export interface DeviceOptions {
  type: string
  wallId: string | null
  segmentIndex: number
  /** Where the device's centre sits, in inches from the segment's start vertex. */
  atIn: number | null
  side: FaceChoice | null
  position: Point | null
  label: string | null
  loadW: number | null
  id: string | null
}

/**
 * A new device as the device tool places it. A wall-mounted type needs a wall
 * and a distance along it, and sits inside a closed wall unless told otherwise;
 * any other type needs a position. Load and footprint stay unset so the plan's
 * catalog defaults apply, as they do for a device placed in the editor.
 */
export function buildDevice(document: PlanDocument, options: DeviceOptions): Built {
  const type = oneOf<DeviceType>('type', options.type, DEVICE_TYPES)
  const base = {
    id: newId(document.devices, options.id),
    type,
    rotation_deg: 0,
    label: options.label,
    load_w: options.loadW,
    length_in: null,
    depth_in: null,
    notes: null,
  }
  let device: Device
  if (catalogEntry(type).mount === 'wall') {
    if (options.wallId === null || options.atIn === null) {
      throw new CliError(`A ${type} mounts on a wall: give --wall and --at.`)
    }
    const wall = wallById(document, options.wallId)
    const length = segmentLength(wall, options.segmentIndex)
    const side = resolveFace(wall, options.side ?? (wall.closed ? 'inside' : 'left'))
    device = {
      ...base,
      attachment: {
        wall_id: wall.id,
        segment_index: options.segmentIndex,
        t: Math.max(0, Math.min(options.atIn, length)),
        side,
      },
      position: null,
    }
  } else {
    if (options.position === null) {
      throw new CliError(`A ${type} is not wall-mounted: give its --position x,y.`)
    }
    device = { ...base, attachment: null, position: { ...options.position } }
  }
  return { commands: [{ type: 'addDevice', device }], ids: [device.id] }
}

/** Options of `circuit add`. */
export interface CircuitOptions {
  name: string | null
  breakerA: number | null
  voltageV: number | null
  kind: string | null
  color: string | null
  id: string | null
}

/**
 * A new circuit as the circuits panel creates it: named `Circuit N`, on the
 * next free palette colour, 15 A at 120 V, power. A colour another circuit
 * already uses is refused, as the panel refuses it.
 */
export function buildCircuit(document: PlanDocument, options: CircuitOptions): Built {
  const circuits = document.circuits
  const color =
    options.color ??
    pickNextCircuitColor(
      circuits.map((circuit) => circuit.color),
      circuits.length,
    )
  if (!HEX_COLOR.test(color)) {
    throw new CliError(`--color must be a hex colour like #1d4ed8; got "${color}".`)
  }
  const taken = circuits.find((circuit) => circuit.color.toLowerCase() === color.toLowerCase())
  if (taken) throw new CliError(`Circuit "${taken.name}" already uses ${color}.`)
  const breakerA = options.breakerA ?? NEW_CIRCUIT_BREAKER_A
  if (!Number.isInteger(breakerA) || breakerA <= 0) {
    throw new CliError('--breaker must be a whole number of amps.')
  }
  const circuit: Circuit = {
    id: newId(circuits, options.id),
    name: options.name ?? `Circuit ${circuits.length + 1}`,
    color,
    breaker_a: breakerA,
    voltage_v: oneOf('voltage', options.voltageV ?? NEW_CIRCUIT_VOLTAGE_V, CIRCUIT_VOLTAGES),
    kind: oneOf('kind', options.kind ?? 'power', CIRCUIT_KINDS),
  }
  return { commands: [{ type: 'addCircuit', circuit }], ids: [circuit.id] }
}

/** Options of `wire add`. */
export interface WireOptions {
  /** A circuit id or exact name; may be omitted when the plan has one circuit. */
  circuit: string | null
  /** The devices to join, in order: two for one wire, more for a daisy chain. */
  deviceIds: string[]
}

function circuitByRef(document: PlanDocument, ref: string | null): Circuit {
  if (ref === null) {
    if (document.circuits.length === 1) return document.circuits[0]
    throw new CliError(
      document.circuits.length === 0
        ? 'The plan has no circuit yet: run `plan circuit add` first.'
        : 'The plan has several circuits: give --circuit.',
    )
  }
  const byId = document.circuits.find((circuit) => circuit.id === ref)
  if (byId) return byId
  const byName = document.circuits.filter((circuit) => circuit.name === ref)
  if (byName.length === 1) return byName[0]
  throw new CliError(
    byName.length > 1
      ? `Several circuits are named "${ref}": give its id.`
      : `No circuit "${ref}".`,
  )
}

/**
 * New wires as the wire tool draws them, each with the tool's default curve:
 * one wire for two devices, a daisy chain (each target the next source) for
 * more.
 */
export function buildWires(document: PlanDocument, options: WireOptions): Built {
  const circuit = circuitByRef(document, options.circuit)
  if (options.deviceIds.length < 2) {
    throw new CliError('A wire joins at least two devices: give --from and --to, or --chain.')
  }
  const commands: EditorCommand[] = []
  const ids: string[] = []
  for (let i = 1; i < options.deviceIds.length; i++) {
    const fromId = options.deviceIds[i - 1]
    const toId = options.deviceIds[i]
    if (fromId === toId) throw new CliError(`A wire cannot join ${fromId} to itself.`)
    const from = endpointOf(document, fromId)
    const to = endpointOf(document, toId)
    const wire: Wire = {
      id: crypto.randomUUID(),
      circuit_id: circuit.id,
      from_device_id: fromId,
      to_device_id: toId,
      control_points: autoCurveControlPoints(from, to),
    }
    commands.push({ type: 'addWire', wire })
    ids.push(wire.id)
  }
  return { commands, ids }
}

function endpointOf(document: PlanDocument, deviceId: string): Point {
  const device = document.devices.find((candidate) => candidate.id === deviceId)
  if (!device) throw new CliError(`No device "${deviceId}". Run \`plan show\` to see the devices.`)
  const point = wireEndpoint(device, document.walls)
  if (!point) throw new CliError(`Device "${deviceId}" has no position a wire can reach.`)
  return point
}
