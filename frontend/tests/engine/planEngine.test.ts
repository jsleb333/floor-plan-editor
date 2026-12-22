import { describe, expect, it } from 'vitest'

import { applyCommand } from '@/engine/commands'
import type { EditorCommand } from '@/engine/commands'
import {
  adoptRelations,
  applyBatch,
  beginGesture,
  executeCommand,
  replayCommands,
} from '@/engine/planEngine'
import type { AppliedCommand } from '@/engine/planEngine'
import type {
  CornerJoint,
  Device,
  FlushJoint,
  Joint,
  PlanDocument,
  Point,
  SurfaceGuide,
  TeeJoint,
  Wall,
} from '@/types/plan'
import { cornerJointId, wireEndpoint } from '@/utils/geometry'
import {
  makeCircuit,
  makeControlLink,
  makeDevice,
  makeDimension,
  makeDocument,
  makeOpening,
  makeWall,
  makeWire,
} from '../helpers/planFactory'

/** Reverts what the engine applied, the way undo does: inverses in reverse order. */
function revert(document: PlanDocument, applied: readonly AppliedCommand[]): PlanDocument {
  let current = document
  for (let i = applied.length - 1; i >= 0; i--) {
    const inverse = applied[i].inverse
    if (inverse) current = applyCommand(current, inverse)
  }
  return current
}

function commandsOf(applied: readonly AppliedCommand[]): EditorCommand[] {
  return applied.map((entry) => entry.command)
}

/** Two walls meeting at (100, 0), held together by a mitred corner. */
function cornerDocument(): PlanDocument {
  return makeDocument({
    walls: [
      makeWall({
        id: 'east',
        vertices: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
      }),
      makeWall({
        id: 'south',
        vertices: [
          { x: 100, y: 0 },
          { x: 100, y: 100 },
        ],
      }),
    ],
    joints: [
      {
        id: 'j',
        kind: 'corner',
        ends: [
          { wall_id: 'east', end: 'end' },
          { wall_id: 'south', end: 'start' },
        ],
        rule: 'miter',
      },
    ],
  })
}

/** A 12" host wall along the y axis and a loose wall 100" to its right. */
function hostAndLooseDocument(): PlanDocument {
  return makeDocument({
    walls: [
      makeWall({
        id: 'host',
        thickness_in: 12,
        vertices: [
          { x: 0, y: 0 },
          { x: 0, y: 200 },
        ],
      }),
      makeWall({
        id: 'loose',
        vertices: [
          { x: 100, y: 100 },
          { x: 200, y: 100 },
        ],
      }),
    ],
    joints: [],
  })
}

function looseWallFrom(x: number): Wall {
  return {
    ...makeWall({ id: 'loose' }),
    vertices: [
      { x, y: 100 },
      { x: x + 100, y: 100 },
    ],
  }
}

describe('executeCommand', () => {
  it('applies a plain command alone, with the inverse that reverts it', () => {
    const document = makeDocument({ walls: [makeWall()] })
    const device = makeDevice({ id: 'outlet' })

    const result = executeCommand(document, { type: 'addDevice', device })

    expect(result.document.devices).toEqual([device])
    expect(result.applied).toEqual([
      {
        command: { type: 'addDevice', device },
        inverse: { type: 'removeDevice', deviceId: 'outlet' },
      },
    ])
    expect(result.compound).toBe(false)
  })

  it('applies nothing when the target does not exist', () => {
    const document = makeDocument()

    const result = executeCommand(document, { type: 'removeDevice', deviceId: 'missing' })

    expect(result.document).toBe(document)
    expect(result.applied).toEqual([])
  })

  it('applies a settings command with no inverse, since it never enters the history', () => {
    const viewport = { center: { x: 5, y: 5 }, zoom: 2 }

    const result = executeCommand(makeDocument(), { type: 'setViewport', viewport })

    expect(result.document.viewport).toEqual(viewport)
    expect(result.applied).toEqual([{ command: { type: 'setViewport', viewport }, inverse: null }])
  })

  it('removes a wall last, after its openings, its devices with their wires and links, and its anchored guides', () => {
    const guide: SurfaceGuide = {
      id: 'guide',
      kind: 'surface',
      wall_id: 'wall-1',
      segment_index: 0,
      side: 'left',
      offset_in: 12,
    }
    const document = makeDocument({
      walls: [makeWall()],
      guides: [guide],
      openings: [makeOpening({ id: 'door' })],
      devices: [makeDevice({ id: 'switch-1' }), makeDevice({ id: 'light-1', attachment: null })],
      circuits: [makeCircuit()],
      wires: [makeWire({ id: 'wire', to_device_id: 'switch-1' })],
      control_links: [makeControlLink({ id: 'link' })],
    })

    const result = executeCommand(document, { type: 'removeWall', wallId: 'wall-1' })

    expect(commandsOf(result.applied).map((command) => command.type)).toEqual([
      'removeOpening',
      'removeWire',
      'removeControlLink',
      'removeDevice',
      'updateGuide',
      'removeWall',
    ])
    expect(result.document.walls).toEqual([])
    expect(result.document.devices.map((device) => device.id)).toEqual(['light-1'])
    expect(result.document.wires).toEqual([])
    expect(result.document.control_links).toEqual([])
    expect(result.document.guides[0].kind).toBe('free')
    expect(result.compound).toBe(true)
    expect(revert(result.document, result.applied)).toEqual(document)
  })

  it('removes a wall with nothing attached as a single, non-compound command', () => {
    const result = executeCommand(makeDocument({ walls: [makeWall()] }), {
      type: 'removeWall',
      wallId: 'wall-1',
    })

    expect(commandsOf(result.applied)).toEqual([{ type: 'removeWall', wallId: 'wall-1' }])
    expect(result.compound).toBe(false)
  })

  it('removes a circuit after its wires', () => {
    const document = makeDocument({
      circuits: [makeCircuit()],
      wires: [makeWire({ id: 'a' }), makeWire({ id: 'b' }), makeWire({ id: 'c', circuit_id: 'x' })],
    })

    const result = executeCommand(document, { type: 'removeCircuit', circuitId: 'circuit-1' })

    expect(result.document.wires.map((wire) => wire.id)).toEqual(['c'])
    expect(commandsOf(result.applied).at(-1)).toEqual({
      type: 'removeCircuit',
      circuitId: 'circuit-1',
    })
    expect(result.compound).toBe(true)
    expect(revert(result.document, result.applied)).toEqual(document)
  })

  it('moves the walls joined to a reshaped wall so their relations still hold', () => {
    const document = cornerDocument()
    const reshaped: Wall = {
      ...makeWall({ id: 'east' }),
      vertices: [
        { x: 0, y: 0 },
        { x: 140, y: 20 },
      ],
    }

    const result = executeCommand(document, { type: 'updateWall', wallId: 'east', wall: reshaped })

    const south = result.document.walls.find((wall) => wall.id === 'south')
    expect(south?.vertices).toEqual([
      { x: 140, y: 20 },
      { x: 100, y: 100 },
    ])
    expect(result.compound).toBe(true)
    expect(revert(result.document, result.applied)).toEqual(document)
  })

  it('treats a wall update as compound even when no neighbour has to move', () => {
    const result = executeCommand(makeDocument({ walls: [makeWall()] }), {
      type: 'updateWall',
      wallId: 'wall-1',
      wall: makeWall({ thickness_in: 6 }),
    })

    expect(result.applied).toHaveLength(1)
    expect(result.compound).toBe(true)
  })
})

describe('adoptRelations', () => {
  it('records the joint a touched wall now implies', () => {
    const moved = applyCommand(hostAndLooseDocument(), {
      type: 'updateWall',
      wallId: 'loose',
      wall: looseWallFrom(6),
    })

    const result = adoptRelations(moved, ['loose'])

    expect(result.document.joints.map((joint) => joint.kind)).toEqual(['tee'])
    expect(commandsOf(result.applied).map((command) => command.type)).toEqual(['addJoints'])
  })

  it('ignores walls that were not touched and relations already recorded', () => {
    const moved = applyCommand(hostAndLooseDocument(), {
      type: 'updateWall',
      wallId: 'loose',
      wall: looseWallFrom(6),
    })
    const adopted = adoptRelations(moved, ['loose']).document

    expect(adoptRelations(moved, []).applied).toEqual([])
    expect(adoptRelations(adopted, ['loose']).applied).toEqual([])
  })

  describe('for a wall teed at the inner corner of a bend', () => {
    /** East then south, 6" thick: inner corner at (97, 3), equally near both segments. */
    const bend = (thicknessIn: number): Wall =>
      makeWall({
        id: 'bend',
        thickness_in: thicknessIn,
        vertices: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
        ],
      })
    /** Leaves the corner westward, past the far end of segment 0: it butts against segment 1. */
    const branch = makeWall({
      id: 'branch',
      vertices: [
        { x: 97, y: 3 },
        { x: -50, y: 3 },
      ],
    })
    const tee: Joint = {
      id: 'tee:branch:start>bend#1',
      kind: 'tee',
      end: { wall_id: 'branch', end: 'start' },
      host: { wall_id: 'bend', segment_index: 1 },
    }
    const document = (): PlanDocument => makeDocument({ walls: [bend(6), branch], joints: [tee] })

    it('adds no second T on the other segment, so later edits keep the wall straight', () => {
      const thicker = applyBatch(document(), [
        { type: 'updateWall', wallId: 'bend', wall: bend(8) },
      ]).document
      const thickest = applyBatch(thicker, [
        { type: 'updateWall', wallId: 'bend', wall: bend(12) },
      ]).document

      expect(thickest.joints).toEqual([tee])
      expect(thickest.walls.find((wall) => wall.id === 'branch')?.vertices).toEqual([
        { x: 94, y: 3 },
        { x: -50, y: 3 },
      ])
    })

    it('still adopts the other segment once the end has moved along it, off the recorded one', () => {
      const moved = applyCommand(document(), {
        type: 'updateWall',
        wallId: 'branch',
        wall: {
          ...branch,
          vertices: [
            { x: 40, y: 3 },
            { x: 40, y: 80 },
          ],
        },
      })

      expect(adoptRelations(moved, ['branch']).document.joints).toHaveLength(2)
    })
  })
})

describe('relations an edit breaks (spec S3)', () => {
  const TEE: TeeJoint = {
    id: 'tee:partition:start>host#0',
    kind: 'tee',
    end: { wall_id: 'partition', end: 'start' },
    host: { wall_id: 'host', segment_index: 0 },
  }

  function wallBetween(id: string, a: Point, b: Point, overrides: Partial<Wall> = {}): Wall {
    return makeWall({ id, vertices: [a, b], ...overrides })
  }

  /** A 12" wall down the y axis at `x`. */
  function hostAt(x: number, toY = 200): Wall {
    return wallBetween('host', { x, y: 0 }, { x, y: toY }, { thickness_in: 12 })
  }

  function partitionFrom(start: Point): Wall {
    return wallBetween('partition', start, { x: 120, y: start.y })
  }

  /** A partition standing on the host's surface at (6, 100). */
  function teed(overrides: Partial<PlanDocument> = {}): PlanDocument {
    return makeDocument({
      walls: [hostAt(0), partitionFrom({ x: 6, y: 100 })],
      joints: [TEE],
      ...overrides,
    })
  }

  /** Each wall edit as a gesture of its own, unlike a batch. */
  function edit(document: PlanDocument, ...walls: Wall[]): PlanDocument {
    return walls.reduce(
      (current, wall) =>
        applyBatch(current, [{ type: 'updateWall', wallId: wall.id, wall }]).document,
      document,
    )
  }

  function wallOf(document: PlanDocument, id: string): Wall {
    const wall = document.walls.find((candidate) => candidate.id === id)
    if (!wall) throw new Error(`no wall ${id}`)
    return wall
  }

  function verticesOf(document: PlanDocument, id: string): Point[] {
    return wallOf(document, id).vertices
  }

  it('lets go of an end pulled off its host, so a later host edit leaves it alone', () => {
    const pulled = edit(teed(), partitionFrom({ x: 40, y: 100 }))

    const after = edit(pulled, hostAt(-30))

    expect(verticesOf(after, 'partition')).toEqual([
      { x: 40, y: 100 },
      { x: 120, y: 100 },
    ])
  })

  it('puts the relations back exactly, order included, when the edit is undone', () => {
    const other: Joint = {
      id: 'tee:other:start>host#0',
      kind: 'tee',
      end: { wall_id: 'other', end: 'start' },
      host: { wall_id: 'host', segment_index: 0 },
    }
    const document = teed({
      walls: [
        hostAt(0),
        partitionFrom({ x: 6, y: 100 }),
        wallBetween('other', { x: 6, y: 50 }, { x: 120, y: 50 }),
      ],
      joints: [TEE, other],
    })

    const pulled = applyBatch(document, [
      { type: 'updateWall', wallId: 'partition', wall: partitionFrom({ x: 40, y: 100 }) },
    ])

    expect(pulled.document.joints).toEqual([other])
    const undone = revert(pulled.document, pulled.applied)
    expect(undone).toEqual(document)
    expect(replayCommands(undone, commandsOf(pulled.applied)).document).toEqual(pulled.document)
  })

  it('keeps an end that left its host and came back within one gesture', () => {
    const { document } = applyBatch(teed(), [
      { type: 'updateWall', wallId: 'partition', wall: partitionFrom({ x: 60, y: 100 }) },
      { type: 'updateWall', wallId: 'partition', wall: partitionFrom({ x: 6, y: 120 }) },
    ])

    expect(document.joints).toEqual([TEE])
    expect(verticesOf(edit(document, hostAt(10)), 'partition')[0]).toEqual({ x: 16, y: 120 })
  })

  it('follows the new host only once an end moves from one host to another', () => {
    const far = (x: number): Wall =>
      wallBetween('far', { x, y: 0 }, { x, y: 200 }, { thickness_in: 6 })
    const document = teed({
      walls: [hostAt(0), wallBetween('partition', { x: 6, y: 100 }, { x: 200, y: 100 }), far(80)],
    })
    const moved = edit(document, wallBetween('partition', { x: 83, y: 100 }, { x: 200, y: 100 }))

    const after = edit(moved, far(90), hostAt(-30))

    expect(verticesOf(after, 'partition')[0]).toEqual({ x: 93, y: 100 })
  })

  it.each([
    ['the host thickens', { ...hostAt(0), thickness_in: 16 }, 8],
    ['the host thins', { ...hostAt(0), thickness_in: 4 }, 2],
    ['the host changes reference side', { ...hostAt(0), reference: 'left' as const }, null],
    ['the partition thickens', { ...partitionFrom({ x: 6, y: 100 }), thickness_in: 6 }, 6],
    [
      'the partition changes reference side',
      { ...partitionFrom({ x: 6, y: 100 }), reference: 'right' as const },
      6,
    ],
  ])('stays attached when %s', (_name, wall, expectedX) => {
    const after = edit(teed(), wall)

    expect(after.joints).toEqual([TEE])
    if (expectedX !== null) {
      expect(verticesOf(after, 'partition')[0]).toEqual({ x: expectedX, y: 100 })
    }
    const x = verticesOf(after, 'partition')[0].x
    const host = wallOf(after, 'host')
    const shifted = edit(after, {
      ...host,
      vertices: host.vertices.map((vertex) => ({ x: vertex.x - 9, y: vertex.y })),
    })
    expect(verticesOf(shifted, 'partition')[0].x).toBeCloseTo(x - 9)
  })

  it('lets go when the host is shortened out of reach, and takes hold again once it is back', () => {
    const shortened = edit(teed(), hostAt(0, 60))

    expect(verticesOf(edit(shortened, hostAt(-30, 60)), 'partition')[0]).toEqual({ x: 6, y: 100 })
    const back = edit(shortened, hostAt(0, 200))
    expect(verticesOf(edit(back, hostAt(-30)), 'partition')[0]).toEqual({ x: -24, y: 100 })
  })

  it('lets go of an end slid along its host past the end of it', () => {
    const slid = edit(teed(), partitionFrom({ x: 6, y: 260 }))

    expect(verticesOf(edit(slid, hostAt(-30)), 'partition')[0]).toEqual({ x: 6, y: 260 })
  })

  it('stays attached to a corner past the end of its host segment, whatever else is edited', () => {
    // The outer corner of an acute bend stands well past the end of either segment.
    const corner = { x: 114.485, y: -6 }
    const host = makeWall({
      id: 'host',
      thickness_in: 12,
      vertices: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 0, y: 100 },
      ],
    })
    const partition = wallBetween('partition', corner, { x: 114.485, y: -90 })

    const after = edit(makeDocument({ walls: [host, partition], joints: [TEE] }), {
      ...partition,
      thickness_in: 6,
    })

    expect(after.joints).toEqual([TEE])
  })

  it('unjoins a corner whose other wall is locked and could not follow', () => {
    const document = cornerDocument()
    const south = { ...wallOf(document, 'south'), locked_segments: [0] }
    const east = (x: number): Wall => wallBetween('east', { x: 0, y: 0 }, { x, y: 0 })
    const apart = edit(document, south, east(60))

    expect(apart.joints).toEqual([])
    const unlocked = edit(apart, { ...south, locked_segments: [] }, east(50))
    expect(verticesOf(unlocked, 'south')).toEqual(south.vertices)
  })

  it('keeps the other walls of a corner joined when one of them is pulled out', () => {
    const arm = (id: string, far: Point, lock = true): Wall =>
      wallBetween(id, { x: 0, y: 0 }, far, { locked_segments: lock ? [0] : [] })
    const document = makeDocument({
      walls: [
        arm('north', { x: 0, y: -100 }),
        arm('south', { x: 0, y: 100 }),
        arm('east', { x: 100, y: 0 }, false),
      ],
      joints: [
        {
          id: 'node',
          kind: 'corner',
          ends: ['north', 'south', 'east'].map((id) => ({ wall_id: id, end: 'start' as const })),
          rule: 'miter',
        },
      ],
    })
    const pulled = edit(document, wallBetween('east', { x: 30, y: 0 }, { x: 100, y: 0 }))

    const after = edit(
      pulled,
      arm('north', { x: 0, y: -100 }, false),
      arm('south', { x: 0, y: 100 }, false),
      wallBetween('north', { x: 5, y: 5 }, { x: 0, y: -100 }),
    )

    expect(verticesOf(after, 'south')[0]).toEqual({ x: 5, y: 5 })
    expect(verticesOf(after, 'east')[0]).toEqual({ x: 30, y: 0 })
  })

  describe('for a thin wall continuing a thick one', () => {
    const FLUSH: FlushJoint = {
      id: 'flush:shell:end|thin:start',
      kind: 'flush',
      a: { ref: { wall_id: 'shell', end: 'end' }, side: 'right' },
      b: { ref: { wall_id: 'thin', end: 'start' }, side: 'right' },
    }
    const thinAt = (y: number, dy = 0): Wall =>
      wallBetween('thin', { x: 100, y }, { x: 200, y: y + dy }, { thickness_in: 4 })
    const shellAt = (y: number, overrides: Partial<Wall> = {}): Wall =>
      wallBetween('shell', { x: 0, y }, { x: 100, y }, { thickness_in: 12, ...overrides })
    const document = (shell = shellAt(0)): PlanDocument =>
      makeDocument({ walls: [shell, thinAt(4)], joints: [FLUSH] })

    it('still brings the other wall along', () => {
      const after = edit(document(), thinAt(24))

      expect(after.joints).toEqual([FLUSH])
      expect(verticesOf(after, 'shell')[0]).toEqual({ x: 0, y: 20 })
    })

    it('lets go when the other wall is locked', () => {
      const locked = shellAt(0, { locked_segments: [0] })
      const apart = edit(document(locked), thinAt(24))

      const after = edit(apart, shellAt(0), thinAt(30))

      expect(verticesOf(after, 'shell')).toEqual(shellAt(0).vertices)
    })

    it('lets go when the thin wall is turned out of line', () => {
      expect(edit(document(), thinAt(4, 50)).joints.map((joint) => joint.id)).not.toContain(
        FLUSH.id,
      )
    })
  })

  describe('left over from before relations were dropped', () => {
    /** Recorded as attached, but drawn 34" away from the host's surface. */
    const stale = (): PlanDocument => teed({ walls: [hostAt(0), partitionFrom({ x: 40, y: 100 })] })

    it.each([
      ['moved', hostAt(-30)],
      ['thickened', { ...hostAt(0), thickness_in: 16 }],
    ])('does not pull the wall back when the host is %s, and drops the relation', (_name, host) => {
      const after = edit(stale(), host)

      expect(verticesOf(after, 'partition')[0]).toEqual({ x: 40, y: 100 })
      expect(after.joints).toEqual([])
    })

    it('is kept, moving nothing, while neither of its walls is edited', () => {
      const document = stale()
      const loose = wallBetween('loose', { x: 300, y: 0 }, { x: 400, y: 0 })

      const after = edit(
        { ...document, walls: [...document.walls, loose] },
        {
          ...loose,
          thickness_in: 6,
        },
      )

      expect(after.joints).toEqual([TEE])
      expect(verticesOf(after, 'partition')).toEqual(verticesOf(document, 'partition'))
    })

    it('holds again when the end is put back on the host', () => {
      const back = edit(stale(), partitionFrom({ x: 6, y: 100 }))

      expect(verticesOf(edit(back, hostAt(10)), 'partition')[0]).toEqual({ x: 16, y: 100 })
    })

    it('still brings the walls of a corner that do meet along', () => {
      const ends = ['east', 'south', 'gone'].map((id) => ({ wall_id: id, end: 'start' as const }))
      const document = makeDocument({
        walls: [
          wallBetween('east', { x: 0, y: 0 }, { x: 100, y: 0 }),
          wallBetween('south', { x: 0, y: 0 }, { x: 0, y: 100 }),
          wallBetween('gone', { x: 50, y: 50 }, { x: 90, y: 90 }),
        ],
        joints: [{ id: 'node', kind: 'corner', ends, rule: 'miter' }],
      })

      const after = edit(document, wallBetween('east', { x: -5, y: -5 }, { x: 100, y: 0 }))

      expect(verticesOf(after, 'south')[0]).toEqual({ x: -5, y: -5 })
      expect(verticesOf(after, 'gone')[0]).toEqual({ x: 50, y: 50 })
      expect(after.joints).toHaveLength(1)
    })
  })

  describe('for a room of four separate walls with a partition', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 200 },
      { x: 0, y: 200 },
    ]
    const shift = (wall: Wall, dx: number, dy: number): Wall => ({
      ...wall,
      vertices: wall.vertices.map(({ x, y }) => ({ x: x + dx, y: y + dy })),
    })
    const room = (): PlanDocument => {
      const walls = [
        ...points.map((point, i) => wallBetween(`side${i}`, point, points[(i + 1) % 4])),
        wallBetween('partition', { x: 100, y: 1.75 }, { x: 100, y: 198.25 }),
      ]
      return adoptRelations(
        makeDocument({ walls }),
        walls.map((wall) => wall.id),
      ).document
    }

    it('keeps every relation, exactly, when the whole room is moved wall by wall', () => {
      const document = room()
      expect(document.joints).toHaveLength(6)

      const moved = applyBatch(
        document,
        document.walls.map((wall) => ({
          type: 'updateWall',
          wallId: wall.id,
          wall: shift(wall, 37.3, -12.7),
        })),
      ).document

      expect(moved.joints).toEqual(document.joints)
      expect(moved.walls).toEqual(document.walls.map((wall) => shift(wall, 37.3, -12.7)))
    })

    it('moves several of its walls together by the same distance, whatever their order', () => {
      const document = room()
      const moveTogether = (...ids: string[]): PlanDocument =>
        applyBatch(document, [
          { type: 'updateWalls', walls: ids.map((id) => shift(wallOf(document, id), 37.3, -12.7)) },
        ]).document

      const moved = moveTogether('partition', 'side1', 'side0')

      for (const id of ['partition', 'side1', 'side0']) {
        expect(wallOf(moved, id)).toEqual(shift(wallOf(document, id), 37.3, -12.7))
      }
      // The two sides left out follow by the corners they share, and only there.
      expect(verticesOf(moved, 'side3')).toEqual([
        { x: 0, y: 200 },
        { x: 37.3, y: -12.7 },
      ])
      for (const order of [
        ['side0', 'side1', 'partition'],
        ['side1', 'partition', 'side0'],
      ]) {
        expect(moveTogether(...order).walls).toEqual(moved.walls)
      }
    })

    it('detaches a locked wall that cannot follow the walls moved together', () => {
      const start = room()
      const document = {
        ...start,
        walls: start.walls.map((wall) =>
          wall.id === 'side3' ? { ...wall, locked_segments: [0] } : wall,
        ),
      }
      const ids = ['side0', 'side1', 'side2', 'partition']

      const { document: moved, applied } = applyBatch(document, [
        { type: 'updateWalls', walls: ids.map((id) => shift(wallOf(document, id), 30, 0)) },
      ])

      expect(wallOf(moved, 'side3')).toEqual(wallOf(document, 'side3'))
      expect(moved.joints).toEqual(
        document.joints.filter((joint) => joint.kind === 'tee' || !joint.id.includes('side3')),
      )
      expect(revert(moved, applied)).toEqual(document)
    })

    it('puts each wall exactly where told, letting go of what that pulls apart', () => {
      const document = room()

      const { document: moved } = applyBatch(document, [
        {
          type: 'updateWalls',
          walls: [
            shift(wallOf(document, 'side0'), 0, -40),
            shift(wallOf(document, 'side1'), 25, 0),
          ],
        },
      ])

      expect(wallOf(moved, 'side0')).toEqual(shift(wallOf(document, 'side0'), 0, -40))
      expect(wallOf(moved, 'side1')).toEqual(shift(wallOf(document, 'side1'), 25, 0))
      expect(moved.joints).toHaveLength(document.joints.length - 1)
    })

    it('carries what is attached to the walls moved together', () => {
      const start = room()
      const device = makeDevice({
        id: 'on-partition',
        attachment: { wall_id: 'partition', segment_index: 0, t: 50, side: 'left' },
        position: null,
      })
      const loose = makeDevice({ id: 'loose', attachment: null, position: { x: 400, y: 0 } })
      const document = {
        ...start,
        devices: [device, loose],
        openings: [makeOpening({ id: 'door', wall_id: 'side0', segment_index: 0, t: 40 })],
        circuits: [makeCircuit()],
        wires: [
          makeWire({
            id: 'wire',
            from_device_id: 'on-partition',
            to_device_id: 'loose',
            control_points: [{ x: 250, y: 80 }],
          }),
        ],
      }
      const move = (...ids: string[]): PlanDocument =>
        applyBatch(document, [
          { type: 'updateWalls', walls: ids.map((id) => shift(wallOf(document, id), 40, 60)) },
        ]).document

      const moved = move('partition', 'side1', 'side0')

      expect(moved.devices).toEqual(document.devices)
      expect(moved.openings).toEqual(document.openings)
      const before = wireEndpoint(device, document.walls)
      const after = wireEndpoint(device, moved.walls)
      expect(before && after && { x: after.x - before.x, y: after.y - before.y }).toEqual({
        x: 40,
        y: 60,
      })
      expect(moved.wires).not.toEqual(document.wires)
      expect(move('side0', 'side1', 'partition').wires).toEqual(moved.wires)
    })

    it('keeps every relation when one side is moved out', () => {
      const document = room()

      const moved = edit(document, shift(wallOf(document, 'side0'), 0, -40))

      expect(moved.joints).toEqual(document.joints)
      expect(verticesOf(moved, 'partition')[0].y).toBeCloseTo(-38.25)
      expect(verticesOf(moved, 'side1')[0]).toEqual({ x: 200, y: -40 })
    })

    it('drops only the relations of a deleted side', () => {
      const document = room()

      const after = applyBatch(document, [{ type: 'removeWall', wallId: 'side0' }]).document

      expect(after.joints).toHaveLength(3)
      expect(after.joints).toEqual(document.joints.filter((joint) => after.joints.includes(joint)))
    })
  })

  describe('when a wall of a corner of three or more is deleted', () => {
    const CENTRE = { x: 0, y: 0 }
    const arm = (id: string, far: Point, overrides: Partial<Wall> = {}): Wall =>
      wallBetween(id, CENTRE, far, overrides)
    const cornerOf = (
      ids: readonly string[],
      overrides: Partial<CornerJoint> = {},
    ): CornerJoint => {
      const ends = ids.map((id) => ({ wall_id: id, end: 'start' as const }))
      return { id: cornerJointId(ends), kind: 'corner', ends, rule: 'miter', ...overrides }
    }
    const ARMS = [
      arm('north', { x: 0, y: -100 }),
      arm('east', { x: 100, y: 0 }),
      arm('south', { x: 0, y: 100 }),
    ]
    const HOST_TEE: TeeJoint = {
      id: 'tee:stub:start>east#0',
      kind: 'tee',
      end: { wall_id: 'stub', end: 'start' },
      host: { wall_id: 'east', segment_index: 0 },
    }
    const NEAR_TEE: TeeJoint = {
      id: 'tee:post:start>north#0',
      kind: 'tee',
      end: { wall_id: 'post', end: 'start' },
      host: { wall_id: 'north', segment_index: 0 },
    }
    /** Three walls meeting at the origin, a stub on the east one and a post on the north one. */
    const star = (corner = cornerOf(['north', 'east', 'south'])): PlanDocument =>
      makeDocument({
        walls: [
          ...ARMS,
          wallBetween('stub', { x: 50, y: 1.75 }, { x: 50, y: 80 }),
          wallBetween('post', { x: -1.75, y: -50 }, { x: -80, y: -50 }),
        ],
        joints: [HOST_TEE, corner, NEAR_TEE],
      })
    const remove = (document: PlanDocument, ...ids: string[]) =>
      applyBatch(
        document,
        ids.map((wallId) => ({ type: 'removeWall', wallId })),
      )
    const northMoved = arm(
      'north',
      { x: 0, y: -100 },
      {
        vertices: [
          { x: 9, y: 7 },
          { x: 0, y: -100 },
        ],
      },
    )

    it('keeps the others joined, so a later edit of one still brings the other', () => {
      const { document } = remove(star(), 'east')

      expect(document.joints).toEqual([cornerOf(['north', 'south']), NEAR_TEE])
      expect(verticesOf(edit(document, northMoved), 'south')[0]).toEqual({ x: 9, y: 7 })
    })

    it('restores the relations exactly on undo and redo, order included', () => {
      const document = star()

      const removed = remove(document, 'east')

      const undone = revert(removed.document, removed.applied)
      expect(undone).toEqual(document)
      expect(replayCommands(undone, commandsOf(removed.applied)).document).toEqual(removed.document)
    })

    it('keeps no corner once a single wall is left, and undoes both deletions', () => {
      const document = star()

      const removed = remove(document, 'east', 'south')

      expect(removed.document.joints).toEqual([NEAR_TEE])
      expect(revert(removed.document, removed.applied)).toEqual(document)
    })

    it.each(['corner:north:start|south:start', 'named-otherwise'])(
      'adds none when the others already have one (%s)',
      (id) => {
        const pair = cornerOf(['south', 'north'], { id })
        const document = { ...star(), joints: [pair, ...star().joints] }

        expect(remove(document, 'east').document.joints).toEqual([pair, NEAR_TEE])
      },
    )

    it('keeps a square corner square', () => {
      const document = star(cornerOf(['north', 'east', 'south'], { rule: 'square' }))

      expect(remove(document, 'east').document.joints[0]).toEqual(
        cornerOf(['north', 'south'], { rule: 'square' }),
      )
    })

    it('does not join walls that had already come apart', () => {
      const apart = star()
      const document = {
        ...apart,
        walls: apart.walls.map((wall) =>
          wall.id === 'south' ? wallBetween('south', { x: 30, y: 30 }, { x: 0, y: 100 }) : wall,
        ),
      }

      const after = remove(document, 'east').document

      expect(after.joints).toEqual([NEAR_TEE])
      expect(verticesOf(edit(after, northMoved), 'south')[0]).toEqual({ x: 30, y: 30 })
    })

    it('keeps them joined when the deleted wall was moved first, in the same batch', () => {
      const { document } = applyBatch(star(), [
        {
          type: 'updateWall',
          wallId: 'east',
          wall: wallBetween('east', { x: 20, y: 10 }, { x: 100, y: 0 }),
        },
        { type: 'removeWall', wallId: 'east' },
      ])

      expect(verticesOf(document, 'south')[0]).toEqual({ x: 20, y: 10 })
      expect(verticesOf(edit(document, northMoved), 'south')[0]).toEqual({ x: 9, y: 7 })
    })
  })

  it('takes hold of the next piece of a split host as soon as an end slides onto it', () => {
    const split = applyBatch(teed(), [
      {
        type: 'splitWall',
        wallId: 'host',
        at: { segment_index: 0, t: 110 },
        newWallId: 'host2',
      },
    ]).document

    const slid = edit(split, partitionFrom({ x: 6, y: 115 }))

    const tees = slid.joints.filter((joint) => joint.kind === 'tee')
    expect(tees.map((joint) => joint.host.wall_id)).toContain('host2')
  })

  it('pulls an end placed inside its host out to the surface, as before', () => {
    // How a wall typed to the host's centreline arrives: loose, but attached.
    const document = teed({ walls: [hostAt(0), partitionFrom({ x: 0, y: 100 })] })

    const after = edit(document, hostAt(10))

    expect(after.joints).toEqual([TEE])
    expect(verticesOf(after, 'partition')[0]).toEqual({ x: 16, y: 100 })
  })
})

describe('applyBatch', () => {
  it('adopts relations once, from where the walls end up rather than where they passed', () => {
    const document = hostAndLooseDocument()

    const passedOver = applyBatch(document, [
      { type: 'updateWall', wallId: 'loose', wall: looseWallFrom(6) },
      { type: 'updateWall', wallId: 'loose', wall: looseWallFrom(400) },
    ])
    const landed = applyBatch(document, [
      { type: 'updateWall', wallId: 'loose', wall: looseWallFrom(50) },
      { type: 'updateWall', wallId: 'loose', wall: looseWallFrom(6) },
    ])

    expect(passedOver.document.joints).toEqual([])
    expect(landed.document.joints.map((joint: Joint) => joint.kind)).toEqual(['tee'])
    expect(revert(landed.document, landed.applied)).toEqual(document)
  })

  it('runs every command through its cascade', () => {
    const document = makeDocument({
      walls: [makeWall()],
      devices: [makeDevice()],
      circuits: [makeCircuit()],
      wires: [makeWire()],
    })

    const result = applyBatch(document, [
      { type: 'removeCircuit', circuitId: 'circuit-1' },
      { type: 'removeWall', wallId: 'wall-1' },
    ])

    expect(result.document).toEqual(makeDocument())
    expect(revert(result.document, result.applied)).toEqual(document)
  })
})

describe('repeated edits of the same walls in one gesture (spec S3)', () => {
  const wallFrom = (id: string, a: Point, b: Point, overrides: Partial<Wall> = {}): Wall =>
    makeWall({ id, vertices: [a, b], ...overrides })
  /** A 100" room of four walls, a partition standing on its top and a shelf standing on the partition. */
  const room = (overrides: Partial<PlanDocument> = {}): PlanDocument => {
    const walls = [
      wallFrom('top', { x: 0, y: 0 }, { x: 100, y: 0 }),
      wallFrom('right', { x: 100, y: 0 }, { x: 100, y: 100 }),
      wallFrom('bottom', { x: 100, y: 100 }, { x: 0, y: 100 }),
      wallFrom('left', { x: 0, y: 100 }, { x: 0, y: 0 }),
      wallFrom('partition', { x: 40, y: 1.75 }, { x: 40, y: 70 }),
      wallFrom('shelf', { x: 41.75, y: 30 }, { x: 80, y: 30 }),
    ]
    return adoptRelations(
      makeDocument({ walls, ...overrides }),
      walls.map((wall) => wall.id),
    ).document
  }
  const wallOf = (document: PlanDocument, id: string): Wall => {
    const wall = document.walls.find((candidate) => candidate.id === id)
    if (!wall) throw new Error(`no wall ${id}`)
    return wall
  }
  const shifted = (wall: Wall, { x: dx, y: dy }: Point, only?: number): Wall => ({
    ...wall,
    vertices: wall.vertices.map((vertex, index) =>
      only === undefined || only === index ? { x: vertex.x + dx, y: vertex.y + dy } : vertex,
    ),
  })
  const reshape = (wall: Wall): EditorCommand => ({ type: 'updateWall', wallId: wall.id, wall })
  const DETOUR: Point[] = [
    { x: 5, y: 38 },
    { x: 30, y: -35 },
    { x: -20, y: 12 },
  ]
  const HOME: Point = { x: 0, y: 0 }

  const edits: [string, (document: PlanDocument, delta: Point) => EditorCommand][] = [
    ['one wall', (document, delta) => reshape(shifted(wallOf(document, 'right'), delta))],
    [
      'one end of a wall',
      (document, delta) => reshape(shifted(wallOf(document, 'right'), delta, 0)),
    ],
    [
      'several walls',
      (document, delta) => ({
        type: 'updateWalls',
        walls: ['right', 'bottom'].map((id) => shifted(wallOf(document, id), delta)),
      }),
    ],
  ]

  it.each(edits)('ends where going straight there does, for %s', (_name, editTo) => {
    const document = room()
    const end = { x: 8, y: -14 }

    const straight = applyBatch(document, [editTo(document, end)])
    const around = applyBatch(
      document,
      [...DETOUR, end].map((delta) => editTo(document, delta)),
    )

    expect(wallOf(straight.document, 'partition')).not.toEqual(wallOf(document, 'partition'))
    expect(around.document).toEqual(straight.document)
    expect(revert(around.document, around.applied)).toEqual(document)
    expect(replayCommands(document, commandsOf(around.applied)).document).toEqual(around.document)
  })

  it.each(edits)(
    'leaves everything as it was after going out and back, for %s',
    (_name, editTo) => {
      const attachedTo = (id: string) => ({
        wall_id: id,
        segment_index: 0,
        t: 20,
        side: 'left' as const,
      })
      const document = room({
        devices: [
          makeDevice({ id: 'a', position: null, attachment: attachedTo('partition') }),
          makeDevice({ id: 'b', position: null, attachment: attachedTo('shelf') }),
        ],
        circuits: [makeCircuit()],
        wires: [
          makeWire({ from_device_id: 'a', to_device_id: 'b', control_points: [{ x: 63, y: 7 }] }),
        ],
      })

      const { document: after } = applyBatch(
        document,
        [...DETOUR, HOME].map((delta) => editTo(document, delta)),
      )

      expect(after).toEqual(document)
    },
  )

  it('adopts nothing for a wall that followed and came back', () => {
    const start = room()
    const document = {
      ...start,
      joints: start.joints.filter((joint) => !joint.id.includes('shelf')),
    }

    const { document: after } = applyBatch(
      document,
      [...DETOUR, HOME].map((delta) => reshape(shifted(wallOf(document, 'right'), delta))),
    )

    expect(after.joints).toEqual(document.joints)
  })

  it('goes on through edits of other kinds of elements, as in a drag of a mixed selection', () => {
    const device = makeDevice({ id: 'loose', attachment: null, position: { x: 300, y: 0 } })
    const document = room({ devices: [device] })

    const { document: after } = applyBatch(
      document,
      [...DETOUR, HOME].flatMap((delta): EditorCommand[] => [
        reshape(shifted(wallOf(document, 'right'), delta)),
        {
          type: 'updateDevice',
          deviceId: 'loose',
          device: { ...device, position: { x: 300 + delta.x, y: delta.y } },
        },
      ]),
    )

    expect(after).toEqual(document)
  })

  it('leaves locked walls and walls already apart where they are, all along', () => {
    const start = room()
    const document = {
      ...start,
      walls: start.walls.map((wall) => {
        if (wall.id === 'bottom') return { ...wall, locked_segments: [0] }
        return wall.id === 'partition' ? shifted(wall, { x: 0, y: 25 }) : wall
      }),
    }
    const moveRight = (deltas: Point[]): PlanDocument =>
      applyBatch(
        document,
        deltas.map((delta) => reshape(shifted(wallOf(document, 'right'), delta))),
      ).document

    const after = moveRight([...DETOUR, { x: 8, y: -14 }])

    for (const id of ['bottom', 'partition'])
      expect(wallOf(after, id)).toEqual(wallOf(document, id))
    expect(after).toEqual(moveRight([{ x: 8, y: -14 }]))
    expect(moveRight([...DETOUR, HOME])).toEqual(document)
  })

  it('starts from where the last edit left the walls once other walls are edited', () => {
    const document = room()
    const run = (current: PlanDocument, ...commands: EditorCommand[]): PlanDocument =>
      commands.reduce((doc, command) => executeCommand(doc, command).document, current)
    const right = wallOf(document, 'right')
    const commands = [
      reshape(shifted(right, { x: 0, y: 30 })),
      // Aims at a wall the first edit made follow.
      reshape(wallFrom('partition', { x: 60, y: 19 }, { x: 60, y: 80 })),
      reshape(shifted(right, { x: 0, y: -10 })),
    ]

    expect(applyBatch(document, commands).document.walls).toEqual(run(document, ...commands).walls)
  })

  it.each<[string, EditorCommand]>([
    [
      'a split',
      { type: 'splitWall', wallId: 'top', at: { segment_index: 0, t: 70 }, newWallId: 'top-2' },
    ],
    ['a deletion', { type: 'removeWall', wallId: 'left' }],
    [
      'an added wall',
      { type: 'addWall', wall: wallFrom('new', { x: 300, y: 0 }, { x: 400, y: 0 }) },
    ],
    ['a change of relations', { type: 'removeJoints', jointIds: ['tee:partition:start>top#0'] }],
  ])('starts from where %s between two edits left the walls', (_name, between) => {
    const document = room()
    const right = wallOf(document, 'right')
    const first = executeCommand(document, reshape(shifted(right, { x: 0, y: 30 }))).document
    const middle = executeCommand(first, between).document
    expect(middle).not.toEqual(first)
    const last = reshape(shifted(right, { x: 0, y: -10 }))

    const batch = applyBatch(document, [reshape(shifted(right, { x: 0, y: 30 })), between, last])

    expect(batch.document.walls).toEqual(executeCommand(middle, last).document.walls)
    expect(revert(batch.document, batch.applied)).toEqual(document)
  })
})

describe('executeCommand wire curves (spec W3)', () => {
  const CONTROLS: Point[] = [
    { x: 40, y: -18 },
    { x: 80, y: -18 },
  ]

  /** Two free devices 120" apart on the x axis, joined by one curved wire. */
  function wiredDocument(): PlanDocument {
    return makeDocument({
      circuits: [makeCircuit({ id: 'c' })],
      devices: [
        makeDevice({ id: 'a', type: 'panel', attachment: null, position: { x: 0, y: 0 } }),
        makeDevice({ id: 'b', attachment: null, position: { x: 120, y: 0 } }),
      ],
      wires: [
        makeWire({
          id: 'w',
          circuit_id: 'c',
          from_device_id: 'a',
          to_device_id: 'b',
          control_points: CONTROLS,
        }),
      ],
    })
  }

  function moved(document: PlanDocument, id: string, position: Point): EditorCommand {
    const device = document.devices.find((candidate) => candidate.id === id) as Device
    return { type: 'updateDevice', deviceId: id, device: { ...device, position } }
  }

  /**
   * The wire's control points in the frame of its live endpoints: (0, 0) at the
   * source, (1, 0) at the target. Moving proportionally keeps them constant.
   */
  function wireFrameOf(document: PlanDocument): Point[] {
    const wire = document.wires[0]
    const deviceById = (id: string) => document.devices.find((device) => device.id === id)
    const from = wireEndpoint(deviceById(wire.from_device_id), document.walls)
    const to = wireEndpoint(deviceById(wire.to_device_id), document.walls)
    if (!from || !to) throw new Error('unresolved wire endpoint')
    const span = { x: to.x - from.x, y: to.y - from.y }
    const norm = span.x * span.x + span.y * span.y
    return wire.control_points.map((point) => {
      const rel = { x: point.x - from.x, y: point.y - from.y }
      return {
        x: (rel.x * span.x + rel.y * span.y) / norm,
        y: (rel.y * span.x - rel.x * span.y) / norm,
      }
    })
  }

  function expectPointsClose(actual: readonly Point[], expected: readonly Point[]): void {
    expect(actual).toHaveLength(expected.length)
    actual.forEach((point, index) => {
      expect(point.x).toBeCloseTo(expected[index].x, 6)
      expect(point.y).toBeCloseTo(expected[index].y, 6)
    })
  }

  it('swings the curve about the fixed end when one device moves, as a compound edit', () => {
    const document = wiredDocument()

    const result = executeCommand(document, moved(document, 'b', { x: 0, y: 240 }))

    expectPointsClose(result.document.wires[0].control_points, [
      { x: 36, y: 80 },
      { x: 36, y: 160 },
    ])
    expect(result.compound).toBe(true)
    expect(revert(result.document, result.applied)).toEqual(document)
  })

  it('leaves wires alone, and the edit plain, when the moved device is not on them', () => {
    const base = wiredDocument()
    const document = {
      ...base,
      devices: [
        ...base.devices,
        makeDevice({ id: 'x', attachment: null, position: { x: 500, y: 500 } }),
      ],
    }

    const result = executeCommand(document, moved(document, 'x', { x: 600, y: 600 }))

    expect(result.document.wires).toEqual(document.wires)
    expect(result.compound).toBe(false)
  })

  it('carries the curve of a wall-attached device when its host wall moves', () => {
    const document = makeDocument({
      walls: [makeWall({ id: 'host' })],
      circuits: [makeCircuit({ id: 'c' })],
      devices: [
        makeDevice({ id: 'a', type: 'panel', attachment: null, position: { x: 0, y: 200 } }),
        makeDevice({
          id: 'b',
          attachment: { wall_id: 'host', segment_index: 0, t: 60, side: 'left' },
        }),
      ],
      wires: [makeWire({ id: 'w', circuit_id: 'c', from_device_id: 'a', to_device_id: 'b' })],
    })
    const host = {
      ...makeWall({ id: 'host' }),
      vertices: [
        { x: 0, y: -60 },
        { x: 120, y: -60 },
      ],
    }

    const result = executeCommand(document, { type: 'updateWall', wallId: 'host', wall: host })

    expectPointsClose(wireFrameOf(result.document), wireFrameOf(document))
    expect(revert(result.document, result.applied)).toEqual(document)
  })

  it('carries the curve of a device on a neighbour the constraint step moves', () => {
    const corner = cornerDocument()
    const document = {
      ...corner,
      circuits: [makeCircuit({ id: 'c' })],
      devices: [
        makeDevice({ id: 'a', type: 'panel', attachment: null, position: { x: 0, y: 200 } }),
        makeDevice({
          id: 'b',
          attachment: { wall_id: 'south', segment_index: 0, t: 30, side: 'left' },
        }),
      ],
      wires: [
        makeWire({
          id: 'w',
          circuit_id: 'c',
          from_device_id: 'a',
          to_device_id: 'b',
          control_points: [
            { x: 20, y: 150 },
            { x: 70, y: 90 },
          ],
        }),
      ],
    }
    const east = {
      ...makeWall({ id: 'east' }),
      vertices: [
        { x: 0, y: 0 },
        { x: 140, y: 20 },
      ],
    }

    const result = executeCommand(document, { type: 'updateWall', wallId: 'east', wall: east })

    expect(result.document.walls[1].vertices[0]).toEqual({ x: 140, y: 20 })
    expectPointsClose(wireFrameOf(result.document), wireFrameOf(document))
    expect(revert(result.document, result.applied)).toEqual(document)
  })

  it('reshapes from the transaction baseline, so a drag over the other end keeps the curve', () => {
    const document = wiredDocument()
    const gesture = beginGesture(document)

    const squeezed = executeCommand(document, moved(document, 'b', { x: 0, y: 0 }), gesture)
    const released = executeCommand(
      squeezed.document,
      moved(squeezed.document, 'b', { x: 50, y: 50 }),
      gesture,
    )

    expectPointsClose(wireFrameOf(released.document), wireFrameOf(document))
  })

  it('starts later reshapes from a curve the user edited inside the transaction', () => {
    const document = wiredDocument()
    const gesture = beginGesture(document)
    const step = executeCommand(document, moved(document, 'a', { x: 10, y: 0 }), gesture)
    const handles = [
      { x: 50, y: -60 },
      { x: 90, y: -18 },
    ]

    const edited = executeCommand(
      step.document,
      {
        type: 'updateWire',
        wireId: 'w',
        wire: { ...step.document.wires[0], control_points: handles },
      },
      gesture,
    )
    const result = executeCommand(
      edited.document,
      moved(edited.document, 'b', { x: 130, y: 0 }),
      gesture,
    )

    expectPointsClose(wireFrameOf(result.document), wireFrameOf(edited.document))
    expect(wireFrameOf(edited.document)).not.toEqual(wireFrameOf(document))
  })

  it('treats a batch as one transaction for wire baselines', () => {
    const document = wiredDocument()

    const result = applyBatch(document, [
      moved(document, 'b', { x: 0, y: 0 }),
      moved(document, 'b', { x: 50, y: 50 }),
    ])

    expectPointsClose(wireFrameOf(result.document), wireFrameOf(document))
  })
})

describe('removing a device with its wires reconnected (W5)', () => {
  function chain(): PlanDocument {
    return makeDocument({
      circuits: [makeCircuit()],
      devices: [
        makeDevice({ id: 'a', position: { x: 0, y: 0 }, attachment: null }),
        makeDevice({ id: 'mid', position: { x: 50, y: 0 }, attachment: null }),
        makeDevice({ id: 'b', position: { x: 100, y: 0 }, attachment: null }),
      ],
      wires: [
        makeWire({ id: 'w1', from_device_id: 'a', to_device_id: 'mid' }),
        makeWire({ id: 'w2', from_device_id: 'mid', to_device_id: 'b' }),
      ],
      control_links: [makeControlLink({ switch_id: 'mid', target_id: 'b' })],
    })
  }

  it('replaces the wires with one bridge, drops the links, and undoes as one step', () => {
    const document = chain()

    const result = executeCommand(document, {
      type: 'removeDevice',
      deviceId: 'mid',
      wires: 'reconnect',
      bridgeWireIds: ['bridge-1'],
    })

    expect(result.document.devices.map((d) => d.id)).toEqual(['a', 'b'])
    expect(result.document.wires.map((w) => [w.from_device_id, w.to_device_id])).toEqual([
      ['a', 'b'],
    ])
    expect(result.document.control_links).toEqual([])
    expect(result.compound).toBe(true)
    expect(revert(result.document, result.applied)).toEqual(document)
  })

  it('is deterministic and fails loudly when ids run short', () => {
    const command: EditorCommand = {
      type: 'removeDevice',
      deviceId: 'mid',
      wires: 'reconnect',
      bridgeWireIds: ['bridge-1'],
    }

    const first = executeCommand(chain(), command)
    const second = executeCommand(chain(), command)

    expect(second.document).toEqual(first.document)
    expect(first.document.wires.map((w) => w.id)).toEqual(['bridge-1'])
    expect(() => executeCommand(chain(), { ...command, bridgeWireIds: [] })).toThrow(
      /bridgeWireIds/,
    )
  })

  it('still deletes the wires when asked to', () => {
    const result = executeCommand(chain(), {
      type: 'removeDevice',
      deviceId: 'mid',
      wires: 'delete',
    })

    expect(result.document.wires).toEqual([])
  })
})

describe('removing a wall with the wires of its devices reconnected (W5)', () => {
  /** panel - w1 - w2 - end on one circuit, w1 and w2 on the wall, plus a second circuit from w3. */
  function wiredWall(): PlanDocument {
    const onWall = (id: string, t: number) =>
      makeDevice({ id, attachment: { wall_id: 'wall-1', segment_index: 0, t, side: 'left' } })
    const free = (id: string, x: number) =>
      makeDevice({ id, attachment: null, position: { x, y: 50 } })
    return makeDocument({
      walls: [makeWall()],
      circuits: [makeCircuit(), makeCircuit({ id: 'circuit-2' })],
      devices: [
        { ...free('panel', 0), type: 'panel' },
        onWall('w1', 20),
        onWall('w2', 60),
        onWall('w3', 100),
        free('end', 100),
        free('other', 150),
      ],
      wires: [
        makeWire({ id: '1', from_device_id: 'panel', to_device_id: 'w1' }),
        makeWire({ id: '2', from_device_id: 'w1', to_device_id: 'w2' }),
        makeWire({ id: '3', from_device_id: 'w2', to_device_id: 'end' }),
        makeWire({
          id: '4',
          circuit_id: 'circuit-2',
          from_device_id: 'panel',
          to_device_id: 'w3',
        }),
        makeWire({
          id: '5',
          circuit_id: 'circuit-2',
          from_device_id: 'w3',
          to_device_id: 'other',
        }),
      ],
      control_links: [makeControlLink({ switch_id: 'w1', target_id: 'end' })],
    })
  }

  it('bridges each circuit across all the devices of the wall, and undoes exactly', () => {
    const document = wiredWall()

    const result = executeCommand(document, {
      type: 'removeWall',
      wallId: 'wall-1',
      wires: 'reconnect',
      bridgeWireIds: ['n1', 'n2'],
    })

    expect(result.document.walls).toEqual([])
    expect(result.document.devices.map((d) => d.id)).toEqual(['panel', 'end', 'other'])
    expect(
      result.document.wires.map((w) => [w.id, w.circuit_id, w.from_device_id, w.to_device_id]),
    ).toEqual([
      ['n1', 'circuit-1', 'panel', 'end'],
      ['n2', 'circuit-2', 'panel', 'other'],
    ])
    expect(result.document.control_links).toEqual([])
    expect(revert(result.document, result.applied)).toEqual(document)
  })

  it('deletes the wires by default', () => {
    const result = executeCommand(wiredWall(), { type: 'removeWall', wallId: 'wall-1' })

    expect(result.document.wires).toEqual([])
  })

  it('fails loudly when the bridge ids run short', () => {
    expect(() =>
      executeCommand(wiredWall(), {
        type: 'removeWall',
        wallId: 'wall-1',
        wires: 'reconnect',
        bridgeWireIds: ['n1'],
      }),
    ).toThrow('removeWall: not enough bridgeWireIds')
  })
})

describe('replayCommands', () => {
  it('undoes a batch exactly when given its inverses in reverse order', () => {
    const document = hostAndLooseDocument()
    const batch = applyBatch(document, [
      { type: 'updateWall', wallId: 'loose', wall: looseWallFrom(6) },
    ])
    const inverses = batch.applied
      .map((entry) => entry.inverse)
      .filter((inverse): inverse is EditorCommand => inverse !== null)
      .reverse()

    const replayed = replayCommands(batch.document, inverses)

    expect(replayed.document).toEqual(document)
  })

  it('applies a command alone, without the cascade the engine would add', () => {
    const document = makeDocument({ walls: [makeWall()], openings: [makeOpening()] })

    const replayed = replayCommands(document, [{ type: 'removeWall', wallId: 'wall-1' }])

    expect(replayed.document.openings).toEqual([makeOpening()])
    expect(replayed.applied).toHaveLength(1)
  })
})

describe('dimension ends anchored to walls (spec S8)', () => {
  /** A wall moved since its dimension was drawn, so the stored points are stale. */
  function anchoredDocument(): PlanDocument {
    return makeDocument({
      walls: [
        makeWall({
          vertices: [
            { x: 0, y: 24 },
            { x: 144, y: 24 },
          ],
          thickness_in: 4,
        }),
      ],
      dimensions: [
        makeDimension({
          id: 'anchored',
          anchor1: { kind: 'vertex', wall_id: 'wall-1', vertex_index: 0 },
          anchor2: { kind: 'face_end', wall_id: 'wall-1', end: 'end', side: 'left' },
        }),
        makeDimension({ id: 'free', p1: { x: 0, y: 60 }, p2: { x: 50, y: 60 } }),
      ],
    })
  }

  it('frees the ends anchored to a deleted wall where they were, in the same compound edit', () => {
    const document = anchoredDocument()

    const result = executeCommand(document, { type: 'removeWall', wallId: 'wall-1' })

    expect(commandsOf(result.applied).map((command) => command.type)).toEqual([
      'updateDimension',
      'removeWall',
    ])
    expect(result.document.dimensions).toEqual([
      makeDimension({ id: 'anchored', p1: { x: 0, y: 24 }, p2: { x: 144, y: 22 } }),
      document.dimensions[1],
    ])
    expect(result.compound).toBe(true)
    expect(revert(result.document, result.applied)).toEqual(document)
  })

  /** East then south, 4" thick, with a dimension across the bend whose stored points are stale. */
  function bendDocument(): PlanDocument {
    const corner = { kind: 'face_corner', wall_id: 'wall-1', vertex_index: 1 } as const
    return makeDocument({
      walls: [
        makeWall({
          vertices: [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
            { x: 100, y: 80 },
          ],
          thickness_in: 4,
        }),
      ],
      dimensions: [
        makeDimension({
          anchor1: { ...corner, side: 'left', bevel_end: 'arriving' },
          anchor2: { ...corner, side: 'right', bevel_end: 'arriving' },
        }),
      ],
    })
  }

  it('frees the ends on the corners of a bend where they were when the wall is deleted', () => {
    const document = bendDocument()

    const result = executeCommand(document, { type: 'removeWall', wallId: 'wall-1' })

    expect(result.document.dimensions).toEqual([
      makeDimension({ p1: { x: 102, y: -2 }, p2: { x: 98, y: 2 } }),
    ])
    expect(revert(result.document, result.applied)).toEqual(document)
  })

  it('stores where the corner of a bend is whenever a dimension on it is written', () => {
    const document = bendDocument()
    const [dimension] = document.dimensions

    const written = executeCommand(document, {
      type: 'updateDimension',
      dimensionId: dimension.id,
      dimension: { ...dimension, offset_in: 30 },
    }).document

    expect(written.dimensions[0]).toMatchObject({ p1: { x: 102, y: -2 }, p2: { x: 98, y: 2 } })
  })

  it('stores where an anchored end resolves whenever a dimension is written', () => {
    const document = anchoredDocument()
    const dimension = { ...document.dimensions[0], id: 'added' }

    const added = executeCommand(document, { type: 'addDimension', dimension }).document

    expect(added.dimensions[2]).toEqual({
      ...dimension,
      p1: { x: 0, y: 24 },
      p2: { x: 144, y: 22 },
    })
  })
})
