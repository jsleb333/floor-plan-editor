import { describe, expect, it } from 'vitest'

import { applyCommand } from '@/engine/commands'
import type { EditorCommand } from '@/engine/commands'
import { adoptRelations, applyBatch, executeCommand } from '@/engine/planEngine'
import type { AppliedCommand } from '@/engine/planEngine'
import type { Joint, PlanDocument, SurfaceGuide, Wall } from '@/types/plan'
import {
  makeCircuit,
  makeControlLink,
  makeDevice,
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
