import { describe, expect, it } from 'vitest'

import { findClampedAttachments, planAcceptClamp } from '@/engine/clampedAttachments'
import { executeCommand, replayCommands } from '@/engine/planEngine'
import type { PlanDocument, Wall } from '@/types/plan'
import {
  makeDevice,
  makeDimension,
  makeDocument,
  makeOpening,
  makeWall,
} from '../helpers/planFactory'

function wallOfLength(lengthIn: number): Wall {
  return makeWall({
    vertices: [
      { x: 0, y: 0 },
      { x: lengthIn, y: 0 },
    ],
  })
}

/** The document after its wall is resized through the engine, as an edit does it. */
function resized(document: PlanDocument, lengthIn: number): PlanDocument {
  return executeCommand(document, {
    type: 'updateWall',
    wallId: 'wall-1',
    wall: wallOfLength(lengthIn),
  }).document
}

/** A 10' wall with a door, an outlet and a dimension end on it, all near its far end. */
function furnishedDocument(): PlanDocument {
  return makeDocument({
    walls: [wallOfLength(120)],
    openings: [makeOpening({ t: 100 })],
    devices: [
      makeDevice({ attachment: { wall_id: 'wall-1', segment_index: 0, t: 110, side: 'left' } }),
    ],
    dimensions: [
      makeDimension({
        anchor2: { kind: 'segment', wall_id: 'wall-1', segment_index: 0, t: 90, side: null },
      }),
    ],
  })
}

describe('findClampedAttachments (spec §4.2)', () => {
  it('finds nothing while everything stands where it was placed', () => {
    expect(findClampedAttachments(furnishedDocument())).toEqual([])
  })

  it('lists each attachment a shrunk segment no longer reaches, with where it is drawn', () => {
    const found = findClampedAttachments(resized(furnishedDocument(), 60))

    expect(found).toEqual([
      {
        target: { kind: 'opening', id: 'opening-1' },
        problem: 'clamped',
        wallId: 'wall-1',
        segmentIndex: 0,
        segmentLengthIn: 60,
        storedT: 100,
        drawnT: 44,
        drawnAt: { x: 44, y: 0 },
      },
      expect.objectContaining({
        target: { kind: 'device', id: 'device-1' },
        storedT: 110,
        drawnT: 60,
      }),
      expect.objectContaining({
        target: { kind: 'dimension', id: 'dimension-1', end: 2 },
        storedT: 90,
        drawnT: 60,
      }),
    ])
  })

  it('clears by itself once the segment is long enough again, positions intact', () => {
    const original = furnishedDocument()
    const restored = resized(resized(original, 60), 120)

    expect(findClampedAttachments(restored)).toEqual([])
    expect(restored.openings).toEqual(original.openings)
    expect(restored.devices).toEqual(original.devices)
    expect(restored.dimensions).toEqual(original.dimensions)
  })

  it.each([
    ['exactly at the end', 120],
    ['past the end by rounding noise', 120 + 1e-9],
    ['past the end by less than any display precision shows', 120.05],
    ['before the start by rounding noise', -1e-9],
  ])('ignores a device %s', (_, t) => {
    const document = makeDocument({
      walls: [wallOfLength(120)],
      devices: [
        makeDevice({ attachment: { wall_id: 'wall-1', segment_index: 0, t, side: 'left' } }),
      ],
    })

    expect(findClampedAttachments(document)).toEqual([])
  })

  it('lists a position before the segment start', () => {
    const document = makeDocument({
      walls: [wallOfLength(120)],
      openings: [makeOpening({ t: 4 })],
    })

    expect(findClampedAttachments(document)).toMatchObject([{ storedT: 4, drawnT: 16 }])
  })

  it('reports an opening wider than its segment as not fitting, even when centred on it', () => {
    const document = makeDocument({
      walls: [wallOfLength(24)],
      openings: [makeOpening({ t: 12, width_in: 32 })],
    })

    expect(findClampedAttachments(document)).toMatchObject([
      { target: { kind: 'opening', id: 'opening-1' }, problem: 'does_not_fit' },
    ])
  })

  it('does not flag an opening exactly as wide as its segment', () => {
    const document = makeDocument({
      walls: [wallOfLength(32)],
      openings: [makeOpening({ t: 16, width_in: 32 })],
    })

    expect(findClampedAttachments(document)).toEqual([])
  })

  it('reports a device on a segment with no length, which is not drawn at all', () => {
    const document = makeDocument({ walls: [wallOfLength(0)], devices: [makeDevice()] })

    expect(findClampedAttachments(document)).toMatchObject([
      { target: { kind: 'device', id: 'device-1' }, problem: 'does_not_fit' },
    ])
  })

  it('leaves out what is not positioned along a segment', () => {
    const document = makeDocument({
      walls: [wallOfLength(60)],
      devices: [makeDevice({ attachment: null, position: { x: 500, y: 0 } })],
      dimensions: [makeDimension({ anchor1: null, p2: { x: 500, y: 0 } })],
    })

    expect(findClampedAttachments(document)).toEqual([])
  })
})

describe('planAcceptClamp (spec §4.2)', () => {
  it.each([
    { kind: 'opening', id: 'opening-1' },
    { kind: 'device', id: 'device-1' },
    { kind: 'dimension', id: 'dimension-1', end: 2 },
  ] as const)('stores where the $kind is drawn, touching no other, and undoes', (target) => {
    const shrunk = resized(furnishedDocument(), 60)
    const command = planAcceptClamp(shrunk, target)
    if (!command) throw new Error('expected a command')

    const result = executeCommand(shrunk, command)

    const others = findClampedAttachments(shrunk).filter(
      (entry) => entry.target.kind !== target.kind,
    )
    expect(findClampedAttachments(result.document)).toEqual(others)
    // Accepted for good: a longer segment no longer moves it back.
    expect(findClampedAttachments(resized(result.document, 120))).toEqual([])
    const inverses = result.applied.flatMap(({ inverse }) => (inverse ? [inverse] : []))
    expect(findClampedAttachments(replayCommands(result.document, inverses).document)).toEqual(
      findClampedAttachments(shrunk),
    )
  })

  it('has nothing to store for an element that stands where it was placed, or is gone', () => {
    const document = furnishedDocument()
    expect(planAcceptClamp(document, { kind: 'opening', id: 'opening-1' })).toBeNull()
    expect(planAcceptClamp(document, { kind: 'device', id: 'gone' })).toBeNull()
  })

  it('has no position to offer an opening that cannot fit', () => {
    const document = resized(furnishedDocument(), 20)
    expect(planAcceptClamp(document, { kind: 'opening', id: 'opening-1' })).toBeNull()
  })
})
