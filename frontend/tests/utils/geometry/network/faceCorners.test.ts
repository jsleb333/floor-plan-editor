import { describe, expect, it } from 'vitest'

import type { Point } from '@/types/plan'
import { cornerHostSegment, resolveWallNetwork } from '@/utils/geometry'
import type { FaceCorner } from '@/utils/geometry'

import { expectPointClose } from '../helpers'
import { resolvedWall, wall } from './fixtures'

/** East then south, 6" thick: outer corner at (103, -3), inner at (97, 3). */
const BEND = wall(
  'bend',
  [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
  ],
  6,
)

function cornersOf(...walls: ReturnType<typeof wall>[]): readonly FaceCorner[] {
  return resolvedWall(resolveWallNetwork(walls, []), walls[0].id).corners
}

function cornerAt(corners: readonly FaceCorner[], point: Point): FaceCorner {
  const found = corners.find(
    (corner) => Math.hypot(corner.point.x - point.x, corner.point.y - point.y) < 1e-6,
  )
  if (!found) throw new Error(`no corner at (${point.x}, ${point.y})`)
  return found
}

describe('face corners of a resolved wall', () => {
  it('names the outer and inner mitre of a bend, each on both adjacent segments', () => {
    const corners = cornersOf(BEND)

    expect(corners).toHaveLength(2)
    expect(cornerAt(corners, { x: 103, y: -3 })).toMatchObject({ side: 'left', segments: [0, 1] })
    expect(cornerAt(corners, { x: 97, y: 3 })).toMatchObject({ side: 'right', segments: [0, 1] })
  })

  it('covers every vertex of a closed wall, the first one included', () => {
    const corners = cornersOf(
      wall(
        'room',
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 80 },
          { x: 0, y: 80 },
        ],
        6,
        'center',
        true,
      ),
    )

    expect(corners).toHaveLength(8)
    expect(cornerAt(corners, { x: -3, y: -3 }).segments).toEqual([3, 0])
    expect(cornerAt(corners, { x: 3, y: 3 }).segments).toEqual([3, 0])
  })

  it('skips a vertex on a straight run, where nothing turns', () => {
    const straight = wall(
      'straight',
      [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 100, y: 0 },
      ],
      6,
    )

    expect(cornersOf(straight)).toEqual([])
  })

  it('gives a bevelled bend the two corners of its bevel, each on its own segment', () => {
    // Doubling back at under 9 degrees: far past the mitre limit.
    const acute = wall(
      'acute',
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 0, y: 15 },
      ],
      6,
    )
    const corners = cornersOf(acute)

    // The concave side's offset ends lie inside the body, so only two remain.
    expect(corners).toHaveLength(2)
    expect(corners.map((corner) => [corner.side, corner.segments])).toEqual([
      ['left', [0]],
      ['left', [1]],
    ])
    expectPointClose(corners[0].point, { x: 100, y: -3 })
  })

  it('drops a corner buried inside another wall and keeps the exposed one', () => {
    // A 12" wall running east over the bend's inner corner but short of the outer one.
    const cover = wall(
      'cover',
      [
        { x: 50, y: 5 },
        { x: 99, y: 5 },
      ],
      12,
    )
    const corners = cornersOf(BEND, cover)

    expect(corners).toHaveLength(1)
    expectPointClose(corners[0].point, { x: 103, y: -3 })
  })
})

describe('cornerHostSegment', () => {
  it.each([
    ['outer corner, north', 'left', { x: 0, y: -1 }, 0],
    ['outer corner, east', 'left', { x: 1, y: 0 }, 1],
    ['outer corner, mostly east', 'left', { x: 3, y: -1 }, 1],
    ['inner corner, south', 'right', { x: 0, y: 1 }, 0],
    ['inner corner, west', 'right', { x: -1, y: 0 }, 1],
  ] as const)('picks the segment the wall butts against: %s', (_name, side, direction, host) => {
    expect(cornerHostSegment(BEND, { side, segments: [0, 1] }, direction)).toBe(host)
  })

  it.each([
    ['outer corner, back through the body', 'left', { x: -1, y: 1 }],
    ['outer corner, along the top face', 'left', { x: -1, y: 0 }],
    ['inner corner, out through the body', 'right', { x: 1, y: -1 }],
  ] as const)(
    'names no segment when the wall leaves neither face: %s',
    (_name, side, direction) => {
      expect(cornerHostSegment(BEND, { side, segments: [0, 1] }, direction)).toBeNull()
    },
  )
})
