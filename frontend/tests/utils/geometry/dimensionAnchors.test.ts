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

/** A 4"-thick wall east then south: outer corner at (102, -2) on the left, inner at (98, 2). */
function bend(overrides: Partial<Wall> = {}): Wall {
  return makeWall({
    id: 'bend',
    thickness_in: 4,
    vertices: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 80 },
    ],
    ...overrides,
  })
}

/** A bend that doubles back at about 11 degrees: too sharp to mitre on either side. */
function hairpin(): Wall {
  return bend({
    vertices: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 0, y: 20 },
    ],
  })
}

/** Where `anchor` lies with `walls` as they are now. */
function pointOf(anchor: DimensionAnchor, ...walls: Wall[]): Point | null {
  return resolveDimensionAnchor(anchor, walls, networkOf(walls))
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

  describe('on a face corner at a bend', () => {
    const outer: DimensionAnchor = {
      kind: 'face_corner',
      wall_id: 'bend',
      vertex_index: 1,
      side: 'left',
      bevel_end: 'arriving',
    }
    const inner: DimensionAnchor = { ...outer, side: 'right' }

    it.each([
      ['as drawn', bend(), { x: 102, y: -2 }, { x: 98, y: 2 }],
      ['thickened', bend({ thickness_in: 12 }), { x: 106, y: -6 }, { x: 94, y: 6 }],
      [
        'on another reference side',
        bend({ reference: 'right' }),
        { x: 104, y: -4 },
        { x: 100, y: 0 },
      ],
      [
        'moved',
        bend({
          vertices: [
            { x: 10, y: 5 },
            { x: 150, y: 5 },
            { x: 150, y: 85 },
          ],
        }),
        { x: 152, y: 3 },
        { x: 148, y: 7 },
      ],
    ])('stays on the outer and inner corner of a wall %s', (_, wall, onOuter, onInner) => {
      expectPointClose(pointOf(outer, wall) as Point, onOuter)
      expectPointClose(pointOf(inner, wall) as Point, onInner)
    })

    it('names the corners at every vertex of a closed wall, the first one included', () => {
      const room = bend({
        closed: true,
        vertices: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 80 },
          { x: 0, y: 80 },
        ],
      })

      expectPointClose(pointOf({ ...outer, vertex_index: 0 }, room) as Point, { x: -2, y: -2 })
      expectPointClose(pointOf({ ...inner, vertex_index: 3 }, room) as Point, { x: 2, y: 78 })
    })

    it('tells the two ends of a bevel apart, and both mean the corner once it mitres again', () => {
      const departing: DimensionAnchor = { ...outer, bevel_end: 'departing' }

      const arrivingPoint = pointOf(outer, hairpin()) as Point
      const departingPoint = pointOf(departing, hairpin()) as Point

      expectPointClose(arrivingPoint, { x: 100, y: -2 })
      expect(departingPoint.y).toBeGreaterThan(0)
      expectPointClose(pointOf(departing, bend()) as Point, { x: 102, y: -2 })
    })

    it('rests on the face beside the vertex once the bend is straightened', () => {
      const straight = bend({
        vertices: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 180, y: 0 },
        ],
      })

      expectPointClose(pointOf(outer, straight) as Point, { x: 100, y: -2 })
      expectPointClose(pointOf(inner, straight) as Point, { x: 100, y: 2 })
    })

    it('keeps its place when another wall covers the corner', () => {
      const cover = makeWall({
        id: 'cover',
        thickness_in: 30,
        vertices: [
          { x: 60, y: 0 },
          { x: 160, y: 0 },
        ],
      })
      const walls = [bend(), cover]
      const network = resolveWallNetwork(walls, [])
      expect(network.walls.get('bend')?.corners).toEqual([])

      expectPointClose(resolveDimensionAnchor(outer, walls, network) as Point, { x: 102, y: -2 })
    })

    it('takes the corner the wall end makes when its vertex has become a free end', () => {
      const [a, b] = cornerPair()

      expectPointClose(pointOf({ ...outer, wall_id: 'a' }, a, b) as Point, { x: 122, y: -2 })
    })

    it('ignores a repeated vertex next to the bend', () => {
      const doubled = bend({
        vertices: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 80 },
        ],
      })

      expectPointClose(pointOf(outer, doubled) as Point, { x: 102, y: -2 })
      expectPointClose(pointOf({ ...outer, vertex_index: 2 }, doubled) as Point, { x: 102, y: -2 })
    })

    it('resolves nothing once the vertex or the wall is gone', () => {
      expect(pointOf({ ...outer, vertex_index: 3 }, bend())).toBeNull()
      expect(pointOf({ ...outer, wall_id: 'gone' }, bend())).toBeNull()
    })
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

  it('records the vertex and the face for a point on a corner at a bend', () => {
    const bent = [bend()]
    const at = (point: Point) => dimensionAnchorAt(point, bent, networkOf(bent))
    const corner = { kind: 'face_corner', wall_id: 'bend', vertex_index: 1, bevel_end: 'arriving' }

    expect(at({ x: 102, y: -2 })).toEqual({ ...corner, side: 'left' })
    expect(at({ x: 98, y: 2 })).toEqual({ ...corner, side: 'right' })
  })

  it('records which end of a bevel a point is on', () => {
    const sharp = [hairpin()]
    const bevelled = networkOf(sharp)
    const corners = bevelled.walls.get('bend')?.corners ?? []

    const anchors = corners.map(({ point }) => dimensionAnchorAt(point, sharp, bevelled))

    expect(anchors).toMatchObject([
      { kind: 'face_corner', vertex_index: 1, side: 'left', bevel_end: 'arriving' },
      { kind: 'face_corner', vertex_index: 1, side: 'left', bevel_end: 'departing' },
    ])
    anchors.forEach((anchor, index) => {
      expectPointClose(pointOf(anchor as DimensionAnchor, ...sharp) as Point, corners[index].point)
    })
  })

  it('names the stored vertex of a corner past a repeated one', () => {
    const doubled = [
      bend({
        vertices: [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 80 },
        ],
      }),
    ]

    expect(dimensionAnchorAt({ x: 102, y: -2 }, doubled, networkOf(doubled))).toMatchObject({
      kind: 'face_corner',
      vertex_index: 2,
    })
  })

  it('prefers the vertex where a face on the reference line puts its corner on it', () => {
    const bent = [bend({ reference: 'left' })]

    expect(dimensionAnchorAt({ x: 100, y: 0 }, bent, networkOf(bent))).toEqual({
      kind: 'vertex',
      wall_id: 'bend',
      vertex_index: 1,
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
