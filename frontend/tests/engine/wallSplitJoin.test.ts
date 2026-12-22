import { describe, expect, it } from 'vitest'

import { findClampedAttachments } from '@/engine/clampedAttachments'
import { applyCommand } from '@/engine/commands'
import type { EditorCommand } from '@/engine/commands'
import { adoptRelations, executeCommand } from '@/engine/planEngine'
import type { AppliedCommand } from '@/engine/planEngine'
import { planJoinWalls, planSplitWall } from '@/engine/wallSplitJoin'
import type {
  Dimension,
  DimensionAnchor,
  Guide,
  Joint,
  PlanDocument,
  Wall,
  WallSide,
} from '@/types/plan'
import {
  cornerJointId,
  deriveJoints,
  resolveDimension,
  resolveGuideLine,
  resolveWallNetwork,
} from '@/utils/geometry'
import { expectSameAttachmentDrawing, expectSameWallDrawing } from '../helpers/drawnGeometry'
import {
  makeDevice,
  makeDimension,
  makeDocument,
  makeOpening,
  makeWall,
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

/** A document with its joints in id order: an undo re-adds joints at the end of the list. */
function canonical(document: PlanDocument): PlanDocument {
  return { ...document, joints: [...document.joints].sort((a, b) => a.id.localeCompare(b.id)) }
}

function wallOf(document: PlanDocument, id: string): Wall {
  const wall = document.walls.find((candidate) => candidate.id === id)
  if (!wall) throw new Error(`no wall ${id}`)
  return wall
}

function run(document: PlanDocument, command: EditorCommand): PlanDocument {
  return executeCommand(document, command).document
}

/** A document whose joints are exactly what its geometry implies, as a healed plan has. */
function healed(document: PlanDocument): PlanDocument {
  return { ...document, joints: deriveJoints(document.walls) }
}

/**
 * An open U: 10' east, 8' south, 10' west, left-referenced and coloured, with
 * segments 0 and 2 locked, a door on the middle segment, an outlet on the first
 * and a baseboard heater on the last.
 */
function uDocument(): PlanDocument {
  return makeDocument({
    walls: [
      makeWall({
        id: 'u',
        vertices: [
          { x: 0, y: 0 },
          { x: 120, y: 0 },
          { x: 120, y: 96 },
          { x: 0, y: 96 },
        ],
        thickness_in: 4.5,
        reference: 'left',
        color: '#123456',
        locked_segments: [0, 2],
      }),
    ],
    openings: [makeOpening({ id: 'door', wall_id: 'u', segment_index: 1, t: 48, width_in: 32 })],
    devices: [
      makeDevice({
        id: 'outlet',
        attachment: { wall_id: 'u', segment_index: 0, t: 30, side: 'right' },
      }),
      makeDevice({
        id: 'heater',
        type: 'baseboard_heater',
        attachment: { wall_id: 'u', segment_index: 2, t: 60, side: 'left' },
      }),
    ],
  })
}

/** A closed 12' x 10' room with a door on its first (top) segment. */
function roomDocument(): PlanDocument {
  return makeDocument({
    walls: [
      makeWall({
        id: 'room',
        vertices: [
          { x: 0, y: 0 },
          { x: 144, y: 0 },
          { x: 144, y: 120 },
          { x: 0, y: 120 },
        ],
        thickness_in: 6,
        closed: true,
        locked_segments: [1],
      }),
    ],
    openings: [makeOpening({ id: 'door', wall_id: 'room', segment_index: 0, t: 72 })],
    devices: [
      makeDevice({
        id: 'outlet',
        attachment: { wall_id: 'room', segment_index: 3, t: 20, side: 'right' },
      }),
    ],
  })
}

describe('splitWall', () => {
  describe('at an interior vertex of an open wall', () => {
    const command: EditorCommand = {
      type: 'splitWall',
      wallId: 'u',
      at: { vertex_index: 2 },
      newWallId: 'u2',
    }

    it('leaves two walls sharing the vertex, each keeping the wall properties and its own locks', () => {
      const after = run(uDocument(), command)

      expect(after.walls.map((wall) => wall.id)).toEqual(['u', 'u2'])
      expect(wallOf(after, 'u')).toEqual({
        ...wallOf(uDocument(), 'u'),
        vertices: [
          { x: 0, y: 0 },
          { x: 120, y: 0 },
          { x: 120, y: 96 },
        ],
        locked_segments: [0],
      })
      expect(wallOf(after, 'u2')).toEqual({
        ...wallOf(uDocument(), 'u'),
        id: 'u2',
        vertices: [
          { x: 120, y: 96 },
          { x: 0, y: 96 },
        ],
        locked_segments: [0],
      })
    })

    it('records the corner that keeps the pieces connected', () => {
      const after = run(uDocument(), command)

      const ends = [
        { wall_id: 'u', end: 'end' as const },
        { wall_id: 'u2', end: 'start' as const },
      ]
      expect(after.joints).toEqual([
        { id: cornerJointId(ends), kind: 'corner', ends, rule: 'miter' },
      ])
    })

    it('moves each attachment to the piece that now holds it', () => {
      const after = run(uDocument(), command)

      expect(after.openings[0]).toMatchObject({ wall_id: 'u', segment_index: 1, t: 48 })
      expect(after.devices.map((device) => device.attachment)).toEqual([
        { wall_id: 'u', segment_index: 0, t: 30, side: 'right' },
        { wall_id: 'u2', segment_index: 0, t: 60, side: 'left' },
      ])
    })

    it('draws exactly what the single wall drew', () => {
      const before = uDocument()
      const after = run(before, command)

      expectSameWallDrawing(before, after)
      expectSameAttachmentDrawing(before, after)
    })

    it('is one compound edit whose inverses restore the document', () => {
      const before = uDocument()
      const result = executeCommand(before, command)

      expect(result.compound).toBe(true)
      expect(canonical(revert(result.document, result.applied))).toEqual(canonical(before))
    })

    it('records exactly the relations the geometry implies, so adoption adds nothing', () => {
      const after = run(healed(uDocument()), command)

      expect(adoptRelations(after, ['u', 'u2']).applied).toEqual([])
    })
  })

  describe('inside a segment', () => {
    const command: EditorCommand = {
      type: 'splitWall',
      wallId: 'u',
      at: { segment_index: 0, t: 80 },
      newWallId: 'u2',
    }

    it('inserts a vertex at the cut and locks both halves of a locked segment', () => {
      const after = run(uDocument(), command)

      expect(wallOf(after, 'u').vertices).toEqual([
        { x: 0, y: 0 },
        { x: 80, y: 0 },
      ])
      expect(wallOf(after, 'u').locked_segments).toEqual([0])
      expect(wallOf(after, 'u2').vertices).toEqual([
        { x: 80, y: 0 },
        { x: 120, y: 0 },
        { x: 120, y: 96 },
        { x: 0, y: 96 },
      ])
      expect(wallOf(after, 'u2').locked_segments).toEqual([0, 2])
    })

    it('measures each moved attachment from the start of its new segment', () => {
      const after = run(uDocument(), { ...command, at: { segment_index: 0, t: 20 } })

      expect(after.devices[0].attachment).toEqual({
        wall_id: 'u2',
        segment_index: 0,
        t: 10,
        side: 'right',
      })
      expect(after.openings[0]).toMatchObject({ wall_id: 'u2', segment_index: 1, t: 48 })
    })

    it('draws exactly what the single wall drew', () => {
      const before = uDocument()

      for (const t of [20, 80]) {
        const after = run(before, { ...command, at: { segment_index: 0, t } })
        expectSameWallDrawing(before, after)
        expectSameAttachmentDrawing(before, after)
      }
    })

    it('splits at the vertex when the cut lands on a segment end', () => {
      const atEnd = run(uDocument(), { ...command, at: { segment_index: 1, t: 96 } })
      const atVertex = run(uDocument(), { ...command, at: { vertex_index: 2 } })

      expect(atEnd).toEqual(atVertex)
    })
  })

  describe('refuses, changing nothing,', () => {
    function refusal(document: PlanDocument, command: EditorCommand): string {
      const result = executeCommand(document, command)
      expect(result.applied).toEqual([])
      expect(result.document).toBe(document)
      const plan =
        command.type === 'splitWall'
          ? planSplitWall(document, command)
          : command.type === 'joinWalls'
            ? planJoinWalls(document, command)
            : null
      if (!plan || plan.ok) throw new Error('expected a refusal')
      return plan.reason
    }

    it('a cut through a door', () => {
      expect(
        refusal(uDocument(), {
          type: 'splitWall',
          wallId: 'u',
          at: { segment_index: 1, t: 40 },
          newWallId: 'u2',
        }),
      ).toMatch(/door/i)
    })

    it('a cut through the cavity a pocket door slides into', () => {
      const document = makeDocument({
        walls: [
          makeWall({
            id: 'w',
            vertices: [
              { x: 0, y: 0 },
              { x: 200, y: 0 },
            ],
          }),
        ],
        openings: [
          makeOpening({ wall_id: 'w', t: 100, width_in: 30, style: 'pocket', hinge: 'left' }),
        ],
      })

      expect(
        refusal(document, {
          type: 'splitWall',
          wallId: 'w',
          at: { segment_index: 0, t: 70 },
          newWallId: 'w2',
        }),
      ).toMatch(/door/i)
    })

    it('a cut through a baseboard heater', () => {
      expect(
        refusal(uDocument(), {
          type: 'splitWall',
          wallId: 'u',
          at: { segment_index: 2, t: 50 },
          newWallId: 'u2',
        }),
      ).toMatch(/baseboard heater/i)
    })

    it('a split at an end of an open wall', () => {
      expect(
        refusal(uDocument(), {
          type: 'splitWall',
          wallId: 'u',
          at: { vertex_index: 3 },
          newWallId: 'u2',
        }),
      ).toMatch(/end/i)
    })

    it('a split where another wall ends, which would change how they meet', () => {
      const document = uDocument()
      document.walls.push(
        makeWall({
          id: 'spur',
          vertices: [
            { x: 120, y: 0 },
            { x: 200, y: 0 },
          ],
        }),
      )

      expect(
        refusal(document, {
          type: 'splitWall',
          wallId: 'u',
          at: { vertex_index: 1 },
          newWallId: 'u2',
        }),
      ).toMatch(/another wall/i)
    })

    it('a split at a corner too sharp to mitre, which would leave a seam', () => {
      const document = makeDocument({
        walls: [
          makeWall({
            id: 'w',
            vertices: [
              { x: 0, y: 0 },
              { x: 100, y: 0 },
              { x: 0, y: 5 },
            ],
            thickness_in: 6,
          }),
        ],
      })

      expect(
        refusal(document, {
          type: 'splitWall',
          wallId: 'w',
          at: { vertex_index: 1 },
          newWallId: 'w2',
        }),
      ).toMatch(/sharp/i)
    })

    it('a new id already in use', () => {
      expect(
        refusal(uDocument(), {
          type: 'splitWall',
          wallId: 'u',
          at: { vertex_index: 1 },
          newWallId: 'u',
        }),
      ).toMatch(/id/i)
    })
  })

  describe('rewrites the relations and guides naming the wall', () => {
    /**
     * The U with a partition butting its first segment from inside at x = 60,
     * and a stub continuing its far end upward at (0, 96).
     */
    function connectedDocument(): PlanDocument {
      const document = uDocument()
      document.walls[0] = { ...document.walls[0], reference: 'center', locked_segments: [] }
      document.walls.push(
        makeWall({
          id: 'partition',
          vertices: [
            { x: 60, y: 2.25 },
            { x: 60, y: 60 },
          ],
        }),
        makeWall({
          id: 'stub',
          vertices: [
            { x: 0, y: 96 },
            { x: 0, y: 160 },
          ],
          thickness_in: 4.5,
        }),
      )
      return healed(document)
    }

    it('moves a T and a corner to the piece that holds them, with ids derived from the new parties', () => {
      const after = run(connectedDocument(), {
        type: 'splitWall',
        wallId: 'u',
        at: { segment_index: 0, t: 30 },
        newWallId: 'u2',
      })

      const ids = (joints: readonly Joint[]) => joints.map((joint) => joint.id).sort()
      expect(ids(after.joints)).toEqual(ids(deriveJoints(after.walls)))
      const tee = after.joints.find(
        (joint): joint is Extract<Joint, { kind: 'tee' }> => joint.kind === 'tee',
      )
      expect(tee?.host).toEqual({ wall_id: 'u2', segment_index: 0 })
      expect(
        after.joints.some(
          (joint) =>
            joint.kind === 'corner' &&
            joint.ends.some((end) => end.wall_id === 'stub' && end.end === 'start'),
        ),
      ).toBe(true)
    })

    it('draws the connected network exactly as before', () => {
      const before = connectedDocument()
      for (const at of [
        { segment_index: 0, t: 30 },
        { segment_index: 0, t: 90 },
        { vertex_index: 2 },
      ]) {
        const after = run(before, { type: 'splitWall', wallId: 'u', at, newWallId: 'u2' })
        expectSameWallDrawing(before, after)
        expect(adoptRelations(after, ['u', 'u2']).applied).toEqual([])
      }
    })

    it('re-anchors surface and point guides on the piece that holds their segment or end', () => {
      const guides: Guide[] = [
        {
          id: 'face',
          kind: 'surface',
          wall_id: 'u',
          segment_index: 2,
          side: 'right',
          offset_in: 6,
        },
        { id: 'tip', kind: 'point', anchor: { wall_id: 'u', end: 'end' }, angle_deg: 90 },
      ]
      const before = { ...uDocument(), guides }
      const after = run(before, {
        type: 'splitWall',
        wallId: 'u',
        at: { vertex_index: 1 },
        newWallId: 'u2',
      })

      expect(after.guides).toEqual([
        { ...guides[0], wall_id: 'u2', segment_index: 1 },
        { ...guides[1], anchor: { wall_id: 'u2', end: 'end' } },
      ])
      const linesBefore = guides.map((guide) =>
        resolveGuideLine(guide, before.walls, resolveWallNetwork(before.walls, before.joints)),
      )
      const linesAfter = after.guides.map((guide) =>
        resolveGuideLine(guide, after.walls, resolveWallNetwork(after.walls, after.joints)),
      )
      expect(linesAfter).toEqual(linesBefore)
    })
  })

  describe('a closed wall', () => {
    it('opens at the vertex into one open wall that starts and ends there', () => {
      const after = run(roomDocument(), {
        type: 'splitWall',
        wallId: 'room',
        at: { vertex_index: 2 },
        newWallId: 'unused',
      })

      expect(after.walls).toHaveLength(1)
      expect(wallOf(after, 'room')).toMatchObject({
        closed: false,
        vertices: [
          { x: 144, y: 120 },
          { x: 0, y: 120 },
          { x: 0, y: 0 },
          { x: 144, y: 0 },
          { x: 144, y: 120 },
        ],
        locked_segments: [3],
      })
      expect(after.openings[0]).toMatchObject({ segment_index: 2, t: 72 })
      expect(after.devices[0].attachment).toMatchObject({ segment_index: 1, t: 20 })
    })

    it('opens inside a segment, inserting the vertex there', () => {
      const after = run(roomDocument(), {
        type: 'splitWall',
        wallId: 'room',
        at: { segment_index: 3, t: 100 },
        newWallId: 'unused',
      })

      expect(wallOf(after, 'room').vertices).toEqual([
        { x: 0, y: 20 },
        { x: 0, y: 0 },
        { x: 144, y: 0 },
        { x: 144, y: 120 },
        { x: 0, y: 120 },
        { x: 0, y: 20 },
      ])
      expect(after.devices[0].attachment).toMatchObject({ segment_index: 4, t: 20 })
      expectSameWallDrawing(roomDocument(), after)
      expectSameAttachmentDrawing(roomDocument(), after)
    })

    it('draws exactly what the ring drew, and splitting the opened wall again keeps it so', () => {
      const before = roomDocument()
      const opened = run(before, {
        type: 'splitWall',
        wallId: 'room',
        at: { vertex_index: 2 },
        newWallId: 'unused',
      })
      const halves = run(opened, {
        type: 'splitWall',
        wallId: 'room',
        at: { vertex_index: 2 },
        newWallId: 'room2',
      })

      expectSameWallDrawing(before, opened)
      expectSameAttachmentDrawing(before, opened)
      expect(halves.walls.map((wall) => wall.vertices.length)).toEqual([3, 3])
      expect(halves.joints.map((joint) => joint.kind)).toEqual(['corner', 'corner'])
      expectSameWallDrawing(before, halves)
      expectSameAttachmentDrawing(before, halves)
      expect(adoptRelations(halves, ['room', 'room2']).applied).toEqual([])
    })
  })
})

describe('joinWalls', () => {
  /** Two walls meeting at (100, 0): `east` ends where `south` starts. */
  function cornerDocument(south: Partial<Wall> = {}): PlanDocument {
    return healed(
      makeDocument({
        walls: [
          makeWall({
            id: 'east',
            vertices: [
              { x: 0, y: 0 },
              { x: 100, y: 0 },
            ],
            reference: 'left',
            color: '#aa0000',
          }),
          makeWall({
            id: 'south',
            vertices: [
              { x: 100, y: 0 },
              { x: 100, y: 80 },
            ],
            reference: 'left',
            ...south,
          }),
        ],
        openings: [
          makeOpening({ id: 'door', wall_id: 'south', segment_index: 0, t: 30, width_in: 30 }),
        ],
        devices: [
          makeDevice({
            id: 'outlet',
            attachment: { wall_id: 'south', segment_index: 0, t: 65, side: 'left' },
          }),
        ],
      }),
    )
  }

  const join: EditorCommand = { type: 'joinWalls', wallId: 'east', otherWallId: 'south' }

  it('merges the second wall into the first, which keeps its id and colour', () => {
    const after = run(cornerDocument(), join)

    expect(after.walls).toEqual([
      {
        ...wallOf(cornerDocument(), 'east'),
        vertices: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 80 },
        ],
      },
    ])
    expect(after.joints).toEqual([])
    expect(after.openings[0]).toMatchObject({ wall_id: 'east', segment_index: 1, t: 30 })
    expect(after.devices[0].attachment).toEqual({
      wall_id: 'east',
      segment_index: 1,
      t: 65,
      side: 'left',
    })
  })

  it('draws exactly what the two walls drew, and inverts back to them', () => {
    const before = cornerDocument()
    const result = executeCommand(before, join)

    expectSameWallDrawing(before, result.document)
    expectSameAttachmentDrawing(before, result.document)
    expect(canonical(revert(result.document, result.applied))).toEqual(canonical(before))
  })

  it('reverses a wall drawn the other way, flipping what is measured along it', () => {
    const before = cornerDocument({
      vertices: [
        { x: 100, y: 80 },
        { x: 100, y: 0 },
      ],
      reference: 'right',
    })
    before.openings[0] = { ...before.openings[0], hinge: 'left', swing: 'in', style: 'pocket' }
    const after = run(before, join)

    expect(wallOf(after, 'east').vertices).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 80 },
    ])
    expect(after.openings[0]).toMatchObject({
      wall_id: 'east',
      segment_index: 1,
      t: 50,
      hinge: 'right',
      swing: 'out',
    })
    expect(after.devices[0].attachment).toEqual({
      wall_id: 'east',
      segment_index: 1,
      t: 15,
      side: 'right',
    })
    expectSameWallDrawing(before, after)
    expectSameAttachmentDrawing(before, after)
  })

  it('puts the second wall first when it leads into the first', () => {
    const before = cornerDocument()
    const after = run(before, { type: 'joinWalls', wallId: 'south', otherWallId: 'east' })

    expect(after.walls.map((wall) => wall.id)).toEqual(['south'])
    expect(wallOf(after, 'south').vertices).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 80 },
    ])
    expect(wallOf(after, 'south').color).toBeNull()
    expect(after.devices[0].attachment).toMatchObject({ wall_id: 'south', segment_index: 1 })
    expectSameWallDrawing(before, after)
    expectSameAttachmentDrawing(before, after)
  })

  it('closes a loop when the far ends meet too', () => {
    const before = healed(
      makeDocument({
        walls: [
          makeWall({
            id: 'a',
            vertices: [
              { x: 0, y: 0 },
              { x: 100, y: 0 },
              { x: 100, y: 80 },
            ],
            locked_segments: [1],
          }),
          makeWall({
            id: 'b',
            vertices: [
              { x: 100, y: 80 },
              { x: 0, y: 80 },
              { x: 0, y: 0 },
            ],
            locked_segments: [0],
          }),
        ],
      }),
    )
    const after = run(before, { type: 'joinWalls', wallId: 'a', otherWallId: 'b' })

    expect(after.walls).toEqual([
      {
        ...wallOf(before, 'a'),
        vertices: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 80 },
          { x: 0, y: 80 },
        ],
        closed: true,
        locked_segments: [1, 2],
      },
    ])
    expect(after.joints).toEqual([])
    expectSameWallDrawing(before, after)
  })

  it('carries the relations of the far ends and frees a guide anchored where they met', () => {
    const before = cornerDocument()
    before.walls.push(
      makeWall({
        id: 'stub',
        vertices: [
          { x: 100, y: 80 },
          { x: 160, y: 80 },
        ],
      }),
    )
    const document = healed(before)
    document.guides = [
      { id: 'meet', kind: 'point', anchor: { wall_id: 'south', end: 'start' }, angle_deg: 45 },
      { id: 'far', kind: 'point', anchor: { wall_id: 'south', end: 'end' }, angle_deg: 0 },
    ]
    const after = run(document, join)

    const ends = [
      { wall_id: 'east', end: 'end' as const },
      { wall_id: 'stub', end: 'start' as const },
    ]
    expect(after.joints).toEqual([{ id: cornerJointId(ends), kind: 'corner', ends, rule: 'miter' }])
    expect(after.guides).toEqual([
      { id: 'meet', kind: 'free', origin: { x: 100, y: 0 }, angle_deg: 45 },
      { id: 'far', kind: 'point', anchor: { wall_id: 'east', end: 'end' }, angle_deg: 0 },
    ])
    expectSameWallDrawing(document, after)
    expect(adoptRelations(after, ['east']).applied).toEqual([])
  })

  it('undoes a split', () => {
    const before = uDocument()
    const split = run(before, {
      type: 'splitWall',
      wallId: 'u',
      at: { segment_index: 1, t: 20 },
      newWallId: 'u2',
    })
    const joined = run(split, { type: 'joinWalls', wallId: 'u', otherWallId: 'u2' })

    expect(joined.walls).toHaveLength(1)
    expect(joined.joints).toEqual([])
    expectSameWallDrawing(before, joined)
    expectSameAttachmentDrawing(before, joined)
  })

  describe('refuses, changing nothing,', () => {
    function refusal(document: PlanDocument, command: EditorCommand): string {
      const result = executeCommand(document, command)
      expect(result.applied).toEqual([])
      if (command.type !== 'joinWalls') throw new Error('expected a join')
      const plan = planJoinWalls(document, command)
      if (plan.ok) throw new Error('expected a refusal')
      return plan.reason
    }

    it('walls of different thickness', () => {
      expect(refusal(cornerDocument({ thickness_in: 6 }), join)).toMatch(/thickness/i)
    })

    it('walls whose reference lines sit on different sides', () => {
      expect(refusal(cornerDocument({ reference: 'center' }), join)).toMatch(/reference/i)
    })

    it('walls that do not meet end to end', () => {
      const document = cornerDocument()
      expect(refusal({ ...document, joints: [] }, join)).toMatch(/meet/i)
    })

    it('a corner a third wall also meets at', () => {
      const before = cornerDocument()
      before.walls.push(
        makeWall({
          id: 'third',
          vertices: [
            { x: 100, y: 0 },
            { x: 100, y: -60 },
          ],
          reference: 'left',
        }),
      )
      expect(refusal(healed(before), join)).toMatch(/another wall/i)
    })

    it('a square-capped corner, which a single wall cannot draw', () => {
      const document = cornerDocument()
      document.joints = document.joints.map((joint) =>
        joint.kind === 'corner' ? { ...joint, rule: 'square' } : joint,
      )
      expect(refusal(document, join)).toMatch(/square/i)
    })

    it('a closed wall', () => {
      const document = roomDocument()
      document.walls.push(makeWall({ id: 'other' }))
      expect(
        refusal(document, { type: 'joinWalls', wallId: 'room', otherWallId: 'other' }),
      ).toMatch(/closed/i)
    })
  })
})

describe('joining across a straight run (spec S3)', () => {
  /** Joins `u` and `u2`, the two pieces every split of this block leaves. */
  const joinBack: EditorCommand = { type: 'joinWalls', wallId: 'u', otherWallId: 'u2' }

  function splitAt(document: PlanDocument, segment: number, t: number, wallId = 'u'): PlanDocument {
    return run(document, {
      type: 'splitWall',
      wallId,
      at: { segment_index: segment, t },
      newWallId: 'u2',
    })
  }

  /** The document with one wall redrawn from its other end, everything on it flipped to match. */
  function redrawnBackwards(document: PlanDocument, wallId: string): PlanDocument {
    const wall = wallOf(document, wallId)
    const last = wall.vertices.length - 2
    const lengthOf = (segment: number): number =>
      Math.hypot(
        wall.vertices[segment + 1].x - wall.vertices[segment].x,
        wall.vertices[segment + 1].y - wall.vertices[segment].y,
      )
    const mirrored = { left: 'right', right: 'left', center: 'center' } as const
    return healed({
      ...document,
      walls: document.walls.map((candidate) =>
        candidate.id === wallId
          ? {
              ...wall,
              vertices: [...wall.vertices].reverse(),
              reference: mirrored[wall.reference],
              locked_segments: wall.locked_segments.map((segment) => last - segment).reverse(),
            }
          : candidate,
      ),
      openings: document.openings.map((opening) =>
        opening.wall_id === wallId
          ? {
              ...opening,
              segment_index: last - opening.segment_index,
              t: lengthOf(opening.segment_index) - opening.t,
              hinge: mirrored[opening.hinge] as 'left' | 'right',
              swing: opening.swing === 'in' ? 'out' : 'in',
            }
          : opening,
      ),
      devices: document.devices.map((device) =>
        device.attachment?.wall_id === wallId
          ? {
              ...device,
              attachment: {
                ...device.attachment,
                segment_index: last - device.attachment.segment_index,
                t: lengthOf(device.attachment.segment_index) - device.attachment.t,
                side: mirrored[device.attachment.side] as 'left' | 'right',
              },
            }
          : device,
      ),
    })
  }

  /** The same walls and attachments, positions compared within rounding. */
  function expectSameRecords(actual: PlanDocument, expected: PlanDocument): void {
    expect(actual.walls).toEqual(expected.walls)
    expect(actual.joints).toEqual(expected.joints)
    expect(actual.openings).toEqual(
      expected.openings.map((opening) => ({ ...opening, t: expect.closeTo(opening.t, 9) })),
    )
    expect(actual.devices).toEqual(
      expected.devices.map((device) =>
        device.attachment
          ? {
              ...device,
              attachment: { ...device.attachment, t: expect.closeTo(device.attachment.t, 9) },
            }
          : device,
      ),
    )
  }

  /** The U with every wall record renamed, as a join keeping the second piece's id leaves it. */
  function renamed(document: PlanDocument, id: string): PlanDocument {
    return {
      ...document,
      walls: document.walls.map((wall) => ({ ...wall, id })),
      openings: document.openings.map((opening) => ({ ...opening, wall_id: id })),
      devices: document.devices.map((device) => ({
        ...device,
        attachment: device.attachment && { ...device.attachment, wall_id: id },
      })),
    }
  }

  /** Cuts of the U on each side of what sits on it: plain, locked and hosting segments. */
  const cuts: [number, number][] = [
    [0, 80],
    [0, 20],
    [1, 20],
    [1, 80],
    [2, 10],
  ]

  it.each(cuts)('gives back the wall split inside segment %i at %i"', (segment, t) => {
    const before = uDocument()

    expectSameRecords(run(splitAt(before, segment, t), joinBack), before)
  })

  it.each(cuts)('does so with the pieces picked in the other order (%i, %i")', (segment, t) => {
    const before = uDocument()
    const after = run(splitAt(before, segment, t), {
      type: 'joinWalls',
      wallId: 'u2',
      otherWallId: 'u',
    })

    expectSameRecords(after, renamed(before, 'u2'))
  })

  it.each(cuts)('does so when the second piece was redrawn backwards (%i, %i")', (segment, t) => {
    const before = uDocument()

    expectSameRecords(run(redrawnBackwards(splitAt(before, segment, t), 'u2'), joinBack), before)
  })

  it('gives back a slanted wall cut where its coordinates round', () => {
    const before = makeDocument({
      walls: [
        makeWall({
          id: 'u',
          vertices: [
            { x: 3.1, y: 7.7 },
            { x: 250.3, y: 133.9 },
          ],
        }),
      ],
    })

    expect(run(splitAt(before, 0, 100 / 3), joinBack).walls).toEqual(before.walls)
  })

  it('gives back a closed wall opened inside a segment, split again and joined', () => {
    const before = roomDocument()
    const opened = splitAt(before, 3, 80, 'room')
    const halves = run(opened, {
      type: 'splitWall',
      wallId: 'room',
      at: { segment_index: 2, t: 50 },
      newWallId: 'u2',
    })
    const after = run(halves, { type: 'joinWalls', wallId: 'room', otherWallId: 'u2' })

    expectSameRecords(after, before)
    expectSameWallDrawing(before, after)
  })

  it('merges a side of a closed wall cut twice back into one segment', () => {
    const before = roomDocument()
    const opened = splitAt(before, 3, 80, 'room')
    // The opened wall runs (0, 40), (0, 0), ... , (0, 120), (0, 40): cut its last segment too.
    const halves = run(opened, {
      type: 'splitWall',
      wallId: 'room',
      at: { segment_index: 4, t: 50 },
      newWallId: 'u2',
    })

    for (const [wallId, otherWallId] of [
      ['room', 'u2'],
      ['u2', 'room'],
    ]) {
      const after = run(halves, { type: 'joinWalls', wallId, otherWallId })
      expect(after.walls).toHaveLength(1)
      expect(after.walls[0]).toMatchObject({ closed: true })
      expect(after.walls[0].vertices).toHaveLength(4)
      expect(after.walls[0].locked_segments).toHaveLength(1)
      expectSameWallDrawing(before, after)
      expectSameAttachmentDrawing(before, after)
    }
  })

  it('leaves the other vertices of a straight run alone', () => {
    const before = makeDocument({
      walls: [
        makeWall({
          id: 'u',
          vertices: [
            { x: 0, y: 0 },
            { x: 40, y: 0 },
            { x: 120, y: 0 },
          ],
        }),
      ],
    })

    expect(run(splitAt(before, 1, 30), joinBack).walls).toEqual(before.walls)
  })

  it('is undone by its inverses', () => {
    const split = splitAt(uDocument(), 0, 20)
    const result = executeCommand(split, joinBack)

    expect(canonical(revert(result.document, result.applied))).toEqual(canonical(split))
  })

  it('carries a T on either piece, and a guide and a dimension along them', () => {
    const base = uDocument()
    base.walls[0] = { ...base.walls[0], reference: 'center', locked_segments: [] }
    for (const [id, x] of [
      ['west', 30],
      ['east', 90],
    ] as const) {
      base.walls.push(
        makeWall({
          id,
          vertices: [
            { x, y: 2.25 },
            { x, y: 60 },
          ],
        }),
      )
    }
    const before: PlanDocument = {
      ...healed(base),
      guides: [
        {
          id: 'face',
          kind: 'surface',
          wall_id: 'u',
          segment_index: 0,
          side: 'left',
          offset_in: 6,
        },
      ],
      dimensions: [
        makeDimension({
          id: 'along',
          anchor1: { kind: 'segment', wall_id: 'u', segment_index: 0, t: 50, side: 'right' },
          anchor2: { kind: 'segment', wall_id: 'u', segment_index: 0, t: 110, side: null },
        }),
      ],
    }
    const after = run(splitAt(before, 0, 60), joinBack)

    expect(canonical(after)).toEqual(canonical(before))
    expect(adoptRelations(after, ['u']).applied).toEqual([])
  })

  it('keeps a dimension on the wall when it measured the corner the join dissolves', () => {
    const split = splitAt(uDocument(), 0, 80)
    split.dimensions = [
      makeDimension({
        anchor1: { kind: 'face_end', wall_id: 'u', end: 'end', side: 'right' },
        anchor2: { kind: 'face_end', wall_id: 'u2', end: 'start', side: 'left' },
      }),
    ]
    const after = run(split, joinBack)

    expect(after.dimensions[0]).toMatchObject({
      anchor1: { kind: 'segment', wall_id: 'u', segment_index: 0, t: 80, side: 'right' },
      anchor2: { kind: 'segment', wall_id: 'u', segment_index: 0, t: 80, side: 'left' },
    })
    expectSameAttachmentDrawing(split, after)
  })

  it('frees a point guide through the vertex on the line it draws', () => {
    const split = splitAt(uDocument(), 0, 80)
    split.guides = [{ id: 'g', kind: 'point', anchor: { wall_id: 'u', end: 'end' }, angle_deg: 30 }]
    const after = run(split, joinBack)

    expect(wallOf(after, 'u').vertices).toHaveLength(4)
    expect(after.guides).toEqual([
      { id: 'g', kind: 'free', origin: { x: 80, y: 0 }, angle_deg: 30 },
    ])
  })

  describe('keeps the vertex', () => {
    /** Joins the pieces and asserts the vertex at (80, 0) stayed and nothing drawn moved. */
    function expectVertexKept(split: PlanDocument): PlanDocument {
      const after = run(split, joinBack)
      expect(after.walls.some((wall) => wall.id === 'u2')).toBe(false)
      expect(wallOf(after, 'u').vertices[1]).toEqual({ x: 80, y: 0 })
      expectSameWallDrawing(split, after)
      expectSameAttachmentDrawing(split, after)
      return after
    }

    function editWall(document: PlanDocument, id: string, edit: Partial<Wall>): PlanDocument {
      return {
        ...document,
        walls: document.walls.map((wall) => (wall.id === id ? { ...wall, ...edit } : wall)),
      }
    }

    it('between a locked and an unlocked segment, each keeping its own state', () => {
      const split = editWall(splitAt(uDocument(), 0, 80), 'u', { locked_segments: [] })

      expect(wallOf(expectVertexKept(split), 'u').locked_segments).toEqual([1, 3])
    })

    it('where the walls turn, however slightly', () => {
      const split = splitAt(uDocument(), 0, 80)
      const turned = editWall(split, 'u2', {
        vertices: [
          { x: 80, y: 0 },
          { x: 120, y: 0.01 },
          { x: 120, y: 96 },
          { x: 0, y: 96 },
        ],
      })

      expectVertexKept(turned)
    })

    it('where the second wall doubles back over the first', () => {
      const document = healed(
        makeDocument({
          walls: [
            makeWall({
              id: 'u',
              vertices: [
                { x: 0, y: 0 },
                { x: 80, y: 0 },
              ],
            }),
            makeWall({
              id: 'u2',
              vertices: [
                { x: 80, y: 0 },
                { x: 30, y: 0 },
              ],
            }),
          ],
        }),
      )

      // Its far end also lands on the first wall's body; only the corner matters here.
      document.joints = document.joints.filter((joint) => joint.kind === 'corner')

      expect(wallOf(run(document, joinBack), 'u').vertices).toHaveLength(3)
    })

    it('when a dimension is anchored to it', () => {
      const split = splitAt(uDocument(), 0, 80)
      split.dimensions = [
        makeDimension({
          p1: { x: 80, y: 0 },
          anchor1: { kind: 'vertex', wall_id: 'u2', vertex_index: 0 },
          p2: { x: 0, y: 0 },
        }),
      ]

      expect(expectVertexKept(split).dimensions[0].anchor1).toEqual({
        kind: 'vertex',
        wall_id: 'u',
        vertex_index: 1,
      })
    })

    it('when an outlet is drawn clamped at it, which a longer segment would release', () => {
      const split = splitAt(uDocument(), 0, 80)
      split.devices[0] = {
        ...split.devices[0],
        attachment: { wall_id: 'u', segment_index: 0, t: 100, side: 'right' },
      }

      const after = expectVertexKept(split)
      expect(after.devices[0].attachment?.t).toBe(100)
      expect(findClampedAttachments(after)).toHaveLength(1)
    })

    it('when an opening is wider than its own segment', () => {
      const split = splitAt(uDocument(), 0, 80)
      split.openings.push(
        makeOpening({ id: 'wide', wall_id: 'u2', segment_index: 0, t: 20, width_in: 60 }),
      )

      expectVertexKept(split)
    })

    it('when a baseboard heater is cut short by it', () => {
      const split = splitAt(uDocument(), 0, 80)
      split.devices.push(
        makeDevice({
          id: 'short',
          type: 'baseboard_heater',
          attachment: { wall_id: 'u', segment_index: 0, t: 75, side: 'left' },
        }),
      )

      expectVertexKept(split)
    })

    it('when the cavity of a pocket door stops at it', () => {
      const split = splitAt(uDocument(), 0, 80)
      split.openings.push(
        makeOpening({
          id: 'pocket',
          wall_id: 'u',
          segment_index: 0,
          t: 60,
          width_in: 30,
          style: 'pocket',
          hinge: 'right',
        }),
      )

      expectVertexKept(split)
    })

    it('when a dimension end along a segment is drawn clamped at it', () => {
      const split = splitAt(uDocument(), 0, 80)
      split.dimensions = [
        makeDimension({
          p2: { x: 0, y: -40 },
          anchor1: { kind: 'segment', wall_id: 'u', segment_index: 0, t: 95, side: null },
        }),
      ]

      expectVertexKept(split)
    })

    it('when a wall abuts right at it unattached, which one long segment would attach', () => {
      const split = splitAt(uDocument(), 0, 80)
      split.walls.push(
        makeWall({
          id: 'spur',
          vertices: [
            { x: 80, y: 4.5 },
            { x: 80, y: 60 },
          ],
        }),
      )

      expect(adoptRelations(expectVertexKept(split), ['u']).applied).toEqual([])
    })
  })
})

describe('clamped attachments through a split or a join (spec §4.2)', () => {
  /** What is listed as clamped, and by how much its stored position misses the drawn one. */
  function shifts(document: PlanDocument): [string, number][] {
    return findClampedAttachments(document).map(({ target, storedT, drawnT }) => [
      target.id,
      Math.abs(storedT - drawnT),
    ])
  }

  /**
   * A 10' wall with a door, an outlet and a dimension end each placed 1' past
   * where it still fits, beyond the end of the wall or before its start.
   */
  function clampedDocument(past: 'end' | 'start', wallId = 'u'): PlanDocument {
    const doorT = past === 'end' ? 120 - 16 + 12 : 16 - 12
    const t = past === 'end' ? 132 : -12
    return makeDocument({
      walls: [makeWall({ id: wallId })],
      openings: [makeOpening({ id: 'door', wall_id: wallId, t: doorT })],
      devices: [
        makeDevice({
          id: 'outlet',
          attachment: { wall_id: wallId, segment_index: 0, t, side: 'left' },
        }),
      ],
      dimensions: [
        makeDimension({
          id: 'dimension',
          p1: { x: 0, y: -40 },
          anchor2: { kind: 'segment', wall_id: wallId, segment_index: 0, t, side: 'left' },
        }),
      ],
    })
  }

  const allShifted: [string, number][] = [
    ['door', 12],
    ['outlet', 12],
    ['dimension', 12],
  ]
  const split: EditorCommand = {
    type: 'splitWall',
    wallId: 'u',
    at: { segment_index: 0, t: 60 },
    newWallId: 'u2',
  }

  it.each(['end', 'start'] as const)(
    'a split of the segment keeps what is clamped at its %s clamped, by as much',
    (past) => {
      const before = clampedDocument(past)
      expect(shifts(before)).toEqual(allShifted)

      const after = run(before, split)

      expect(after.devices[0].attachment?.wall_id).toBe(past === 'end' ? 'u2' : 'u')
      expect(shifts(after)).toEqual(allShifted)
      expectSameAttachmentDrawing(before, after)
      expect(run(after, { type: 'joinWalls', wallId: 'u', otherWallId: 'u2' })).toEqual({
        ...before,
        dimensions: after.dimensions.map((dimension) => ({
          ...dimension,
          anchor2: before.dimensions[0].anchor2,
        })),
      })
    },
  )

  it('lengthening the piece brings back what the split wall had clamped', () => {
    const after = run(clampedDocument('end'), split)
    const piece = wallOf(after, 'u2')
    const longer = run(after, {
      type: 'updateWall',
      wallId: 'u2',
      wall: { ...piece, vertices: [piece.vertices[0], { x: 160, y: 0 }] },
    })

    expect(findClampedAttachments(longer)).toEqual([])
    expect(longer.openings[0].t).toBe(56)
    expect(longer.devices[0].attachment?.t).toBe(72)
  })

  it.each(['end', 'start'] as const)(
    'a join reversing the wall keeps what is clamped at its %s clamped, by as much',
    (past) => {
      const document = clampedDocument(past, 'back')
      const before = healed({
        ...document,
        walls: [
          ...document.walls,
          makeWall({
            id: 'first',
            vertices: [
              { x: 120, y: 90 },
              { x: 120, y: 0 },
            ],
          }),
        ],
      })
      const after = run(before, { type: 'joinWalls', wallId: 'first', otherWallId: 'back' })

      expect(after.walls).toHaveLength(1)
      expect(shifts(after)).toEqual(allShifted)
      expectSameWallDrawing(before, after)
      expectSameAttachmentDrawing(before, after)
    },
  )

  it('a join reversing a straight run keeps the vertex a dimension end is clamped at', () => {
    const document = clampedDocument('end', 'back')
    const before = healed({
      ...document,
      openings: [],
      devices: [],
      walls: [
        ...document.walls,
        makeWall({
          id: 'first',
          vertices: [
            { x: 200, y: 0 },
            { x: 120, y: 0 },
          ],
        }),
      ],
    })
    const join: EditorCommand = { type: 'joinWalls', wallId: 'first', otherWallId: 'back' }
    const after = run(before, join)

    expect(wallOf(after, 'first').vertices).toHaveLength(3)
    expect(shifts(after)).toEqual([['dimension', 12]])
    expectSameAttachmentDrawing(before, after)
    const result = executeCommand(before, join)
    expect(canonical(revert(result.document, result.applied))).toEqual(canonical(before))
  })
})

describe('dimension anchors through a split or a join (spec S8)', () => {
  /** `document` plus the given dimensions, each end's stored point where its anchor resolves. */
  function withDimensions(
    document: PlanDocument,
    dimensions: readonly Partial<Dimension>[],
  ): PlanDocument {
    const network = resolveWallNetwork(document.walls, document.joints)
    return {
      ...document,
      dimensions: dimensions.map((overrides) =>
        resolveDimension(makeDimension(overrides), document.walls, network),
      ),
    }
  }

  function anchorsOf(document: PlanDocument): [DimensionAnchor | null, DimensionAnchor | null][] {
    return document.dimensions.map((dimension) => [dimension.anchor1, dimension.anchor2])
  }

  function cornerOf(
    wallId: string,
    vertexIndex: number,
    side: WallSide,
    bevelEnd: 'arriving' | 'departing' = 'arriving',
  ): DimensionAnchor {
    return {
      kind: 'face_corner',
      wall_id: wallId,
      vertex_index: vertexIndex,
      side,
      bevel_end: bevelEnd,
    }
  }

  function uWithDimensions(): PlanDocument {
    return withDimensions(uDocument(), [
      {
        id: 'corners',
        anchor1: { kind: 'vertex', wall_id: 'u', vertex_index: 3 },
        anchor2: { kind: 'vertex', wall_id: 'u', vertex_index: 2 },
      },
      {
        id: 'faces',
        anchor1: { kind: 'segment', wall_id: 'u', segment_index: 0, t: 50, side: 'right' },
        anchor2: { kind: 'face_end', wall_id: 'u', end: 'end', side: 'left' },
      },
      { id: 'free', p1: { x: -30, y: 0 }, p2: { x: -30, y: 96 } },
    ])
  }

  it('a split at a vertex re-addresses every anchored end on the piece that holds it', () => {
    const before = uWithDimensions()
    const after = run(before, {
      type: 'splitWall',
      wallId: 'u',
      at: { vertex_index: 2 },
      newWallId: 'u2',
    })

    expect(anchorsOf(after)).toEqual([
      [
        { kind: 'vertex', wall_id: 'u2', vertex_index: 1 },
        { kind: 'vertex', wall_id: 'u', vertex_index: 2 },
      ],
      [
        { kind: 'segment', wall_id: 'u', segment_index: 0, t: 50, side: 'right' },
        { kind: 'face_end', wall_id: 'u2', end: 'end', side: 'left' },
      ],
      [null, null],
    ])
    expectSameAttachmentDrawing(before, after)
  })

  it('a split inside a segment measures a point on it from the start of its new segment', () => {
    const before = uWithDimensions()
    const after = run(before, {
      type: 'splitWall',
      wallId: 'u',
      at: { segment_index: 0, t: 20 },
      newWallId: 'u2',
    })

    expect(anchorsOf(after)).toEqual([
      [
        { kind: 'vertex', wall_id: 'u2', vertex_index: 3 },
        { kind: 'vertex', wall_id: 'u2', vertex_index: 2 },
      ],
      [
        { kind: 'segment', wall_id: 'u2', segment_index: 0, t: 30, side: 'right' },
        { kind: 'face_end', wall_id: 'u2', end: 'end', side: 'left' },
      ],
      [null, null],
    ])
    expectSameAttachmentDrawing(before, after)
  })

  it('opening a closed wall renumbers its vertices and segments from the cut', () => {
    const before = withDimensions(roomDocument(), [
      {
        anchor1: { kind: 'vertex', wall_id: 'room', vertex_index: 0 },
        anchor2: { kind: 'segment', wall_id: 'room', segment_index: 3, t: 20, side: 'left' },
      },
    ])
    const after = run(before, {
      type: 'splitWall',
      wallId: 'room',
      at: { vertex_index: 2 },
      newWallId: 'unused',
    })

    expect(anchorsOf(after)).toEqual([
      [
        { kind: 'vertex', wall_id: 'room', vertex_index: 2 },
        { kind: 'segment', wall_id: 'room', segment_index: 1, t: 20, side: 'left' },
      ],
    ])
    expectSameAttachmentDrawing(before, after)
  })

  /** `east` ends where `south` starts, at (100, 0); `south` may be drawn the other way. */
  function cornerWithDimensions(reversed: boolean): PlanDocument {
    const south = makeWall({
      id: 'south',
      vertices: reversed
        ? [
            { x: 100, y: 80 },
            { x: 100, y: 0 },
          ]
        : [
            { x: 100, y: 0 },
            { x: 100, y: 80 },
          ],
      reference: reversed ? 'right' : 'left',
    })
    const document = healed(
      makeDocument({
        walls: [
          makeWall({
            id: 'east',
            vertices: [
              { x: 0, y: 0 },
              { x: 100, y: 0 },
            ],
            reference: 'left',
          }),
          south,
        ],
      }),
    )
    const southFar = reversed ? 'start' : 'end'
    const southMeet = reversed ? 'end' : 'start'
    return withDimensions(document, [
      {
        id: 'along',
        anchor1: { kind: 'vertex', wall_id: 'south', vertex_index: reversed ? 0 : 1 },
        anchor2: { kind: 'segment', wall_id: 'south', segment_index: 0, t: 20, side: 'left' },
      },
      {
        id: 'corners',
        anchor1: { kind: 'face_end', wall_id: 'east', end: 'end', side: 'right' },
        anchor2: { kind: 'face_end', wall_id: 'south', end: southFar, side: 'right' },
      },
      {
        id: 'meet',
        anchor1: { kind: 'face_end', wall_id: 'south', end: southMeet, side: 'left' },
        anchor2: { kind: 'vertex', wall_id: 'east', vertex_index: 0 },
      },
    ])
  }

  const join: EditorCommand = { type: 'joinWalls', wallId: 'east', otherWallId: 'south' }

  it('a join moves anchors onto the merged wall, one on the corner where they met onto its bend', () => {
    const before = cornerWithDimensions(false)
    const after = run(before, join)

    expect(anchorsOf(after)).toEqual([
      [
        { kind: 'vertex', wall_id: 'east', vertex_index: 2 },
        { kind: 'segment', wall_id: 'east', segment_index: 1, t: 20, side: 'left' },
      ],
      [
        cornerOf('east', 1, 'right'),
        { kind: 'face_end', wall_id: 'east', end: 'end', side: 'right' },
      ],
      [
        cornerOf('east', 1, 'left', 'departing'),
        { kind: 'vertex', wall_id: 'east', vertex_index: 0 },
      ],
    ])
    expectSameAttachmentDrawing(before, after)
  })

  it('a join reversing the second wall measures from the other end and swaps its faces', () => {
    const before = cornerWithDimensions(true)
    const after = run(before, join)

    expect(anchorsOf(after)).toEqual([
      [
        { kind: 'vertex', wall_id: 'east', vertex_index: 2 },
        { kind: 'segment', wall_id: 'east', segment_index: 1, t: 60, side: 'right' },
      ],
      [
        cornerOf('east', 1, 'right'),
        { kind: 'face_end', wall_id: 'east', end: 'end', side: 'left' },
      ],
      [
        cornerOf('east', 1, 'right', 'departing'),
        { kind: 'vertex', wall_id: 'east', vertex_index: 0 },
      ],
    ])
    expectSameAttachmentDrawing(before, after)
  })

  /** The outer and inner corner at every bend of `wallId`, one dimension per vertex. */
  function acrossBends(wallId: string, vertices: readonly number[]): Partial<Dimension>[] {
    return vertices.map((vertex) => ({
      id: `bend-${vertex}`,
      anchor1: cornerOf(wallId, vertex, 'left'),
      anchor2: cornerOf(wallId, vertex, 'right'),
    }))
  }

  it('a split at a bend turns its corners into the end corners of the first piece', () => {
    const before = withDimensions(uDocument(), acrossBends('u', [1, 2]))
    const after = run(before, {
      type: 'splitWall',
      wallId: 'u',
      at: { vertex_index: 1 },
      newWallId: 'u2',
    })

    expect(anchorsOf(after)).toEqual([
      [
        { kind: 'face_end', wall_id: 'u', end: 'end', side: 'left' },
        { kind: 'face_end', wall_id: 'u', end: 'end', side: 'right' },
      ],
      [cornerOf('u2', 1, 'left'), cornerOf('u2', 1, 'right')],
    ])
    expectSameAttachmentDrawing(before, after)

    const back = run(after, { type: 'joinWalls', wallId: 'u', otherWallId: 'u2' })
    expect(anchorsOf(back)).toEqual(anchorsOf(before))
    expectSameAttachmentDrawing(before, back)
  })

  it('a split inside a segment keeps the corners of the bends on either side', () => {
    const before = withDimensions(uDocument(), acrossBends('u', [1, 2]))
    const after = run(before, {
      type: 'splitWall',
      wallId: 'u',
      at: { segment_index: 1, t: 10 },
      newWallId: 'u2',
    })

    expect(anchorsOf(after)).toEqual([
      [cornerOf('u', 1, 'left'), cornerOf('u', 1, 'right')],
      [cornerOf('u2', 1, 'left'), cornerOf('u2', 1, 'right')],
    ])
    expectSameAttachmentDrawing(before, after)
  })

  it('a closed wall keeps its corners when opened, cut in two and closed again', () => {
    const closed = withDimensions(roomDocument(), acrossBends('room', [0, 1, 2, 3]))
    const opened = run(closed, {
      type: 'splitWall',
      wallId: 'room',
      at: { vertex_index: 1 },
      newWallId: 'unused',
    })

    expect(anchorsOf(opened).map(([left]) => left)).toEqual([
      cornerOf('room', 3, 'left'),
      cornerOf('room', 0, 'left'),
      cornerOf('room', 1, 'left'),
      cornerOf('room', 2, 'left'),
    ])
    expectSameAttachmentDrawing(closed, opened)

    const halves = run(opened, {
      type: 'splitWall',
      wallId: 'room',
      at: { vertex_index: 2 },
      newWallId: 'half',
    })
    expect(anchorsOf(halves).map(([left]) => left)).toEqual([
      cornerOf('half', 1, 'left'),
      { kind: 'face_end', wall_id: 'room', end: 'start', side: 'left' },
      cornerOf('room', 1, 'left'),
      { kind: 'face_end', wall_id: 'room', end: 'end', side: 'left' },
    ])
    expectSameAttachmentDrawing(closed, halves)

    const again = run(halves, { type: 'joinWalls', wallId: 'room', otherWallId: 'half' })
    expect(wallOf(again, 'room').closed).toBe(true)
    expect(anchorsOf(again).every(([left]) => left?.kind === 'face_corner')).toBe(true)
    expectSameAttachmentDrawing(closed, again)
  })

  it('reversing a wall to join it swaps the faces of its corners and the ends of their bevels', () => {
    const document = healed(
      makeDocument({
        walls: [
          makeWall({
            id: 'west',
            thickness_in: 4,
            vertices: [
              { x: -100, y: 60 },
              { x: 0, y: 0 },
            ],
          }),
          // Doubles back too sharply to mitre, then drawn towards the corner with `west`.
          makeWall({
            id: 'zigzag',
            thickness_in: 4,
            vertices: [
              { x: 0, y: 20 },
              { x: 100, y: 0 },
              { x: 0, y: 0 },
            ],
          }),
        ],
      }),
    )
    const before = withDimensions(document, [
      {
        anchor1: cornerOf('zigzag', 1, 'right'),
        anchor2: cornerOf('zigzag', 1, 'right', 'departing'),
      },
    ])
    const after = run(before, { type: 'joinWalls', wallId: 'west', otherWallId: 'zigzag' })

    expect(anchorsOf(after)).toEqual([
      [cornerOf('west', 2, 'left', 'departing'), cornerOf('west', 2, 'left')],
    ])
    expectSameAttachmentDrawing(before, after)
  })

  it('a join at a corner too sharp to mitre keeps every end on its own end of the bevel', () => {
    const document = healed(
      makeDocument({
        walls: [
          makeWall({ id: 'out', thickness_in: 4 }),
          makeWall({
            id: 'back',
            thickness_in: 4,
            vertices: [
              { x: 120, y: 0 },
              { x: 0, y: 20 },
            ],
          }),
        ],
      }),
    )
    const before = withDimensions(
      document,
      (['left', 'right'] as const).map((side) => ({
        id: side,
        anchor1: { kind: 'face_end', wall_id: 'out', end: 'end', side },
        anchor2: { kind: 'face_end', wall_id: 'back', end: 'start', side },
      })),
    )
    const after = run(before, { type: 'joinWalls', wallId: 'out', otherWallId: 'back' })

    expect(anchorsOf(after)).toEqual([
      [cornerOf('out', 1, 'left'), cornerOf('out', 1, 'left', 'departing')],
      [cornerOf('out', 1, 'right'), cornerOf('out', 1, 'right', 'departing')],
    ])
    expectSameAttachmentDrawing(before, after)
  })

  it('a join dropping a straight vertex renumbers the corners past it', () => {
    const split = run(withDimensions(uDocument(), acrossBends('u', [1, 2])), {
      type: 'splitWall',
      wallId: 'u',
      at: { segment_index: 0, t: 80 },
      newWallId: 'u2',
    })
    const after = run(split, { type: 'joinWalls', wallId: 'u', otherWallId: 'u2' })

    expect(wallOf(after, 'u').vertices).toHaveLength(4)
    expect(anchorsOf(after)).toEqual([
      [cornerOf('u', 1, 'left'), cornerOf('u', 1, 'right')],
      [cornerOf('u', 2, 'left'), cornerOf('u', 2, 'right')],
    ])
    expectSameAttachmentDrawing(split, after)
  })

  it('a corner a later edit of the merged wall moves takes the dimension along', () => {
    const joined = run(cornerWithDimensions(false), join)
    const wall = wallOf(joined, 'east')
    const after = run(joined, {
      type: 'updateWall',
      wallId: 'east',
      wall: { ...wall, thickness_in: 8 },
    })
    const network = resolveWallNetwork(after.walls, after.joints)

    const inner = resolveDimension(after.dimensions[1], after.walls, network).p1
    expect(inner.x).toBeCloseTo(92, 9)
    expect(inner.y).toBeCloseTo(8, 9)
  })

  it('a join inverts back to the anchors it rewrote', () => {
    const before = cornerWithDimensions(true)
    const result = executeCommand(before, join)

    expect(canonical(revert(result.document, result.applied))).toEqual(canonical(before))
  })
})
