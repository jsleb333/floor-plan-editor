import { describe, expect, it } from 'vitest'

import type { DimensionAnchor, Point, Wall } from '@/types/plan'
import {
  deriveJoints,
  dimensionAnchorAt,
  resolveDimension,
  resolveDimensionAnchor,
  resolveWallNetwork,
} from '@/utils/geometry'
import { makeDimension, makeWall } from '../../helpers/planFactory'
import { expectPointClose } from './helpers'

/** A 4"-thick wall along +x and a second one turning down (+y) from its end, mitred. */
function cornerPair(): Wall[] {
  return [
    makeWall({ id: 'a', thickness_in: 4 }),
    makeWall({
      id: 'b',
      thickness_in: 4,
      vertices: [
        { x: 120, y: 0 },
        { x: 120, y: 96 },
      ],
    }),
  ]
}

function networkOf(walls: Wall[]) {
  return resolveWallNetwork(walls, deriveJoints(walls))
}

describe('resolveDimensionAnchor', () => {
  it('follows a vertex wherever the wall now puts it', () => {
    const moved = makeWall({
      vertices: [
        { x: 10, y: 5 },
        { x: 150, y: 5 },
      ],
    })

    const point = resolveDimensionAnchor(
      { kind: 'vertex', wall_id: 'wall-1', vertex_index: 1 },
      [moved],
      networkOf([moved]),
    )

    expect(point).toEqual({ x: 150, y: 5 })
  })

  it('places a segment anchor along the reference line, or on the face it names', () => {
    const walls = [makeWall({ thickness_in: 4 })]
    const network = networkOf(walls)
    const along = (side: 'left' | 'right' | null): Point | null =>
      resolveDimensionAnchor(
        { kind: 'segment', wall_id: 'wall-1', segment_index: 0, t: 30, side },
        walls,
        network,
      )

    // Travel +x: the left face is up-screen (-y).
    expect(along(null)).toEqual({ x: 30, y: 0 })
    expectPointClose(along('left') as Point, { x: 30, y: -2 })
    expectPointClose(along('right') as Point, { x: 30, y: 2 })
  })

  it('clamps a segment anchor onto a segment shortened under it (spec §4.2)', () => {
    const walls = [
      makeWall({
        vertices: [
          { x: 0, y: 0 },
          { x: 20, y: 0 },
        ],
      }),
    ]

    const point = resolveDimensionAnchor(
      { kind: 'segment', wall_id: 'wall-1', segment_index: 0, t: 30, side: null },
      walls,
      networkOf(walls),
    )

    expect(point).toEqual({ x: 20, y: 0 })
  })

  it('resolves a face end through the network, so a mitred corner is the corner drawn', () => {
    const walls = cornerPair()

    const point = resolveDimensionAnchor(
      { kind: 'face_end', wall_id: 'a', end: 'end', side: 'left' },
      walls,
      networkOf(walls),
    )

    expectPointClose(point as Point, { x: 122, y: -2 })
  })

  it('resolves nothing once the wall or the vertex it names is gone', () => {
    const walls = [makeWall()]
    const network = networkOf(walls)

    expect(
      resolveDimensionAnchor({ kind: 'vertex', wall_id: 'gone', vertex_index: 0 }, walls, network),
    ).toBeNull()
    expect(
      resolveDimensionAnchor(
        { kind: 'vertex', wall_id: 'wall-1', vertex_index: 5 },
        walls,
        network,
      ),
    ).toBeNull()
  })
})

describe('resolveDimension', () => {
  it('replaces each anchored end by its live position and keeps free ends as stored', () => {
    const walls = [
      makeWall({
        vertices: [
          { x: 0, y: 0 },
          { x: 200, y: 0 },
        ],
      }),
    ]
    const dimension = makeDimension({
      p1: { x: 0, y: 0 },
      p2: { x: 120, y: 0 },
      anchor2: { kind: 'vertex', wall_id: 'wall-1', vertex_index: 1 },
    })

    const resolved = resolveDimension(dimension, walls, networkOf(walls))

    expect(resolved.p1).toEqual({ x: 0, y: 0 })
    expect(resolved.p2).toEqual({ x: 200, y: 0 })
    expect(resolved.anchor2).toEqual(dimension.anchor2)
  })

  it('falls back to the stored point when an anchor no longer resolves', () => {
    const dimension = makeDimension({
      anchor1: { kind: 'vertex', wall_id: 'gone', vertex_index: 0 },
    })

    const resolved = resolveDimension(dimension, [], networkOf([]))

    expect(resolved.p1).toEqual(dimension.p1)
  })

  it('hands back a free dimension untouched', () => {
    const dimension = makeDimension()

    expect(resolveDimension(dimension, [makeWall()], networkOf([makeWall()]))).toBe(dimension)
  })
})

describe('dimensionAnchorAt', () => {
  const walls = cornerPair()
  const network = networkOf(walls)

  function roundTrip(point: Point): DimensionAnchor | null {
    const anchor = dimensionAnchorAt(point, walls, network)
    if (anchor) expectPointClose(resolveDimensionAnchor(anchor, walls, network) as Point, point)
    return anchor
  }

  it('records a vertex for a point on a reference-line vertex', () => {
    expect(roundTrip({ x: 0, y: 0 })).toEqual({ kind: 'vertex', wall_id: 'a', vertex_index: 0 })
  })

  it('records a face end for a point on a visible wall corner', () => {
    expect(roundTrip({ x: 122, y: -2 })).toEqual({
      kind: 'face_end',
      wall_id: 'a',
      end: 'end',
      side: 'left',
    })
    expect(roundTrip({ x: 0, y: 2 })).toEqual({
      kind: 'face_end',
      wall_id: 'a',
      end: 'start',
      side: 'right',
    })
  })

  it('records a point along the reference line, e.g. a segment midpoint', () => {
    expect(roundTrip({ x: 60, y: 0 })).toEqual({
      kind: 'segment',
      wall_id: 'a',
      segment_index: 0,
      t: 60,
      side: null,
    })
  })

  it('records a point along a face with the face it lies on', () => {
    expect(roundTrip({ x: 118, y: 40 })).toEqual({
      kind: 'segment',
      wall_id: 'b',
      segment_index: 0,
      t: 40,
      side: 'right',
    })
  })

  it('records nothing for a point off every wall', () => {
    expect(dimensionAnchorAt({ x: 60, y: 30 }, walls, network)).toBeNull()
  })

  it('records nothing where a face reaches past its segment, rather than move the point', () => {
    // Wall a's left face runs on to the mitre at x = 122, beyond its spine end.
    expect(dimensionAnchorAt({ x: 121, y: -2 }, walls, network)).toBeNull()
  })
})
