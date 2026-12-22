import { describe, expect, it } from 'vitest'

import type { Wall } from '@/types/plan'
import {
  deriveJoints,
  hostContactAt,
  hostOffsetGaps,
  hostOffsetT,
  nextDimensionAnchor,
  parallelFaceGaps,
  resolveWallNetwork,
} from '@/utils/geometry'
import type { GapSubject, HostOffsetSubject } from '@/utils/geometry'
import { makeWall } from '../../helpers/planFactory'
import { expectPointClose } from './helpers'

/** Horizontal subject segment on the x axis, 3½" centered: faces at y = ±1.75. */
const SUBJECT: GapSubject = {
  a: { x: 0, y: 0 },
  b: { x: 120, y: 0 },
  thicknessIn: 3.5,
  reference: 'center',
}

describe('parallelFaceGaps', () => {
  it('measures face to face against a parallel wall below (right of travel)', () => {
    // Neighbour at y=50, 4" centered: facing face at y=48. Gap = 48 - 1.75.
    const neighbour = makeWall({
      id: 'below',
      vertices: [
        { x: 0, y: 50 },
        { x: 120, y: 50 },
      ],
      thickness_in: 4,
    })
    const gaps = parallelFaceGaps(SUBJECT, [neighbour], { wallId: 'self', segmentIndex: 0 })
    expect(gaps.left).toBeNull()
    expect(gaps.right).not.toBeNull()
    expect(gaps.right?.distanceIn).toBeCloseTo(46.25)
    if (gaps.right) {
      expectPointClose(gaps.right.from, { x: 60, y: 1.75 })
      expectPointClose(gaps.right.to, { x: 60, y: 48 })
    }
  })

  it('measures both sides when parallel walls flank the segment', () => {
    const below = makeWall({
      id: 'below',
      vertices: [
        { x: 0, y: 50 },
        { x: 120, y: 50 },
      ],
      thickness_in: 4,
    })
    const above = makeWall({
      id: 'above',
      vertices: [
        { x: 0, y: -30 },
        { x: 120, y: -30 },
      ],
      thickness_in: 4,
    })
    const gaps = parallelFaceGaps(SUBJECT, [below, above], { wallId: 'self', segmentIndex: 0 })
    expect(gaps.right?.distanceIn).toBeCloseTo(46.25)
    expect(gaps.left?.distanceIn).toBeCloseTo(26.25)
  })

  it('keeps only the nearest face per side', () => {
    const near = makeWall({
      id: 'near',
      vertices: [
        { x: 0, y: 20 },
        { x: 120, y: 20 },
      ],
      thickness_in: 4,
    })
    const far = makeWall({
      id: 'far',
      vertices: [
        { x: 0, y: 60 },
        { x: 120, y: 60 },
      ],
      thickness_in: 4,
    })
    const gaps = parallelFaceGaps(SUBJECT, [far, near], { wallId: 'self', segmentIndex: 0 })
    expect(gaps.right?.distanceIn).toBeCloseTo(16.25)
  })

  it('measures the opposite side of the subject wall itself on a closed loop', () => {
    const room = makeWall({
      id: 'room',
      vertices: [
        { x: 0, y: 0 },
        { x: 120, y: 0 },
        { x: 120, y: 96 },
        { x: 0, y: 96 },
      ],
      closed: true,
    })
    const gaps = parallelFaceGaps(SUBJECT, [room], { wallId: 'room', segmentIndex: 0 })
    // Interior gap: north inner face y = 96 - 1.75 to subject face y = 1.75.
    expect(gaps.right?.distanceIn).toBeCloseTo(92.5)
    expect(gaps.left).toBeNull()
  })

  it.each([
    // Faces of the 3½" subject: y = ±1.75 centred, 0 and 3.5 on its left face, -3.5 and 0 on its right.
    { reference: 'center', anchor: 'near', left: 26.25, right: 46.25 },
    { reference: 'center', anchor: 'reference', left: 28, right: 48 },
    { reference: 'center', anchor: 'far', left: 29.75, right: 49.75 },
    { reference: 'left', anchor: 'near', left: 28, right: 44.5 },
    { reference: 'left', anchor: 'reference', left: 28, right: 48 },
    { reference: 'left', anchor: 'far', left: 31.5, right: 48 },
    { reference: 'right', anchor: 'near', left: 24.5, right: 48 },
    { reference: 'right', anchor: 'reference', left: 28, right: 48 },
    { reference: 'right', anchor: 'far', left: 28, right: 51.5 },
  ] as const)(
    'measures from the $anchor anchor of a $reference-reference segment',
    ({ reference, anchor, left, right }) => {
      const flank = (id: string, y: number): Wall =>
        makeWall({
          id,
          thickness_in: 4,
          vertices: [
            { x: 0, y },
            { x: 120, y },
          ],
        })

      const gaps = parallelFaceGaps(
        { ...SUBJECT, reference },
        [flank('above', -30), flank('below', 50)],
        { wallId: 'self', segmentIndex: 0 },
        { left: anchor, right: anchor },
      )

      expect(gaps.left?.distanceIn).toBeCloseTo(left)
      expect(gaps.right?.distanceIn).toBeCloseTo(right)
      expect(gaps.left?.from.y).toBeCloseTo(left - 28)
      expect(gaps.right?.to.y).toBeCloseTo(48)
    },
  )

  it('ignores perpendicular walls and walls with no shared span', () => {
    const perpendicular = makeWall({
      id: 'perpendicular',
      vertices: [
        { x: 60, y: 10 },
        { x: 60, y: 90 },
      ],
    })
    const offside = makeWall({
      id: 'offside',
      vertices: [
        { x: 200, y: 50 },
        { x: 320, y: 50 },
      ],
    })
    const gaps = parallelFaceGaps(SUBJECT, [perpendicular, offside], {
      wallId: 'self',
      segmentIndex: 0,
    })
    expect(gaps.left).toBeNull()
    expect(gaps.right).toBeNull()
  })
})

/** A 20' host on the x axis, 6" centred: faces at y = ±3. */
const HOST = makeWall({
  id: 'host',
  vertices: [
    { x: 0, y: 0 },
    { x: 240, y: 0 },
  ],
  thickness_in: 6,
})

/** A partition crossing the host square at `x`, `thickness` centred. */
function crossing(id: string, x: number, thickness = 4): Wall {
  return makeWall({
    id,
    vertices: [
      { x, y: -60 },
      { x, y: 60 },
    ],
    thickness_in: thickness,
  })
}

/** A 3½" centred wall about to leave the host square, at `t` on its left (y < 0) face. */
function subjectAt(t: number, overrides: Partial<HostOffsetSubject> = {}): HostOffsetSubject {
  return {
    t,
    side: 'left',
    direction: null,
    thicknessIn: 3.5,
    reference: 'center',
    ...overrides,
  }
}

describe('hostOffsetGaps', () => {
  it('measures from the near faces of the wall being placed to the facing faces of crossing walls', () => {
    const walls = [HOST, crossing('a', 48), crossing('b', 180, 6)]

    const gaps = hostOffsetGaps(HOST, 0, subjectAt(120), walls)

    // Partition a's facing face at x=50, the subject's near face at 120-1.75.
    expect(gaps.left?.distanceIn).toBeCloseTo(68.25)
    expect(gaps.left?.featureT).toBeCloseTo(50)
    // Partition b's facing face at x=177, the subject's near face at 121.75.
    expect(gaps.right?.distanceIn).toBeCloseTo(55.25)
    // Chips ride the host face the subject stands on (y = -3).
    if (gaps.left) {
      expectPointClose(gaps.left.from, { x: 118.25, y: -3 })
      expectPointClose(gaps.left.to, { x: 50, y: -3 })
    }
  })

  it('names the face of the placed wall each chip measures from, for the S1a tint', () => {
    // Leaving the host upward (travel -y): the left face of travel is at x - 1.75.
    const gaps = hostOffsetGaps(HOST, 0, subjectAt(120), [HOST])

    expect(gaps.left?.subjectFace).toBe('left')
    expect(gaps.right?.subjectFace).toBe('right')
  })

  it('cycles each chip between near face, reference line and far face', () => {
    const walls = [HOST, crossing('a', 48)]

    const reference = hostOffsetGaps(HOST, 0, subjectAt(120), walls, {
      anchors: { left: 'reference', right: 'near' },
    })
    const far = hostOffsetGaps(HOST, 0, subjectAt(120), walls, {
      anchors: { left: 'far', right: 'near' },
    })

    expect(reference.left?.distanceIn).toBeCloseTo(70)
    expect(reference.left?.subjectFace).toBeNull()
    expect(far.left?.distanceIn).toBeCloseTo(71.75)
    expect(far.left?.subjectFace).toBe('right')
  })

  it('places the near face against the reference side the wall is drawn with', () => {
    // Reference on the left face: the whole 3½" grows to the right of travel
    // (+x when leaving upward), so the left chip's near face IS the reference line.
    const gaps = hostOffsetGaps(HOST, 0, subjectAt(120, { reference: 'left' }), [HOST])

    expect(gaps.left?.distanceIn).toBeCloseTo(120)
    expect(gaps.right?.distanceIn).toBeCloseTo(240 - 123.5)
  })

  it('measures along the host for a wall arriving at an angle', () => {
    // Arriving at 45°: each face meets the host 1.75·√2 from the reference line.
    const direction = { x: Math.SQRT1_2, y: Math.SQRT1_2 }
    const gaps = hostOffsetGaps(HOST, 0, subjectAt(120, { direction }), [HOST])

    expect(gaps.left?.distanceIn).toBeCloseTo(120 - 1.75 * Math.SQRT2)
  })

  it('counts a partition butting the face the subject stands on, not one on the far face', () => {
    const above = makeWall({
      id: 'above',
      vertices: [
        { x: 60, y: -3 },
        { x: 60, y: -100 },
      ],
      thickness_in: 4,
    })
    const below = makeWall({
      id: 'below',
      vertices: [
        { x: 200, y: 3 },
        { x: 200, y: 100 },
      ],
      thickness_in: 4,
    })

    const gaps = hostOffsetGaps(HOST, 0, subjectAt(120), [HOST, above, below])

    expect(gaps.left?.featureT).toBeCloseTo(62)
    expect(gaps.right?.featureT).toBe(240)
  })

  it("measures to the inside face of the host loop's own adjacent walls", () => {
    const room = makeWall({
      id: 'room',
      vertices: [
        { x: 0, y: 0 },
        { x: 240, y: 0 },
        { x: 240, y: 120 },
        { x: 0, y: 120 },
      ],
      thickness_in: 6,
      closed: true,
    })

    // Inside the room is below the top segment: its right of travel.
    const gaps = hostOffsetGaps(room, 0, subjectAt(120, { side: 'right' }), [room])

    expect(gaps.left?.featureT).toBeCloseTo(3)
    expect(gaps.right?.featureT).toBeCloseTo(237)
  })

  it('falls back to the host segment ends when nothing crosses', () => {
    const gaps = hostOffsetGaps(HOST, 0, subjectAt(100, { thicknessIn: 0 }), [HOST])

    expect(gaps.left?.featureT).toBe(0)
    expect(gaps.left?.distanceIn).toBeCloseTo(100)
    expect(gaps.right?.distanceIn).toBeCloseTo(140)
  })
})

describe('hostOffsetGaps at the corners of the host', () => {
  /** Readings from x = 100 to where the host's surface ends, for a subject with no thickness. */
  function readings(host: Wall, side: 'left' | 'right', walls: readonly Wall[] = [host]) {
    const [a, b] = host.vertices
    const t = Math.abs(100 - a.x)
    const gaps = hostOffsetGaps(host, 0, subjectAt(t, { side, thicknessIn: 0 }), walls)
    const [toStart, toEnd] = [gaps.left?.distanceIn, gaps.right?.distanceIn]
    return a.x < b.x ? { west: toStart, east: toEnd } : { west: toEnd, east: toStart }
  }

  // A 6" room drawn on (0,0)-(240,120), measured along its top wall. Drawn
  // eastward the outside is the left of travel; drawn westward, the right.
  it.each([
    { drawn: 'east', reference: 'center', outside: [-3, 243], inside: [3, 237] },
    { drawn: 'east', reference: 'left', outside: [0, 240], inside: [6, 234] },
    { drawn: 'east', reference: 'right', outside: [-6, 246], inside: [0, 240] },
    { drawn: 'west', reference: 'center', outside: [-3, 243], inside: [3, 237] },
    { drawn: 'west', reference: 'left', outside: [-6, 246], inside: [0, 240] },
    { drawn: 'west', reference: 'right', outside: [0, 240], inside: [6, 234] },
  ] as const)(
    'reads the outside and inside of a room drawn $drawn, reference $reference',
    ({ drawn, reference, outside, inside }) => {
      const corners = [
        { x: 0, y: 0 },
        { x: 240, y: 0 },
        { x: 240, y: 120 },
        { x: 0, y: 120 },
      ]
      const [nw, ne, se, sw] = corners
      const room = makeWall({
        id: 'room',
        vertices: drawn === 'east' ? corners : [ne, nw, sw, se],
        thickness_in: 6,
        reference,
        closed: true,
      })
      const [outer, inner] =
        drawn === 'east' ? (['left', 'right'] as const) : (['right', 'left'] as const)

      const out = readings(room, outer)
      expect(out.west).toBeCloseTo(100 - outside[0])
      expect(out.east).toBeCloseTo(outside[1] - 100)
      const within = readings(room, inner)
      expect(within.west).toBeCloseTo(100 - inside[0])
      expect(within.east).toBeCloseTo(inside[1] - 100)
    },
  )

  it.each([
    { reference: 'center', drawn: 'away', outside: 245, inside: 235 },
    { reference: 'center', drawn: 'toward', outside: 245, inside: 235 },
    // Drawn downward its left of travel is east, so the body grows west, into the inside.
    { reference: 'left', drawn: 'away', outside: 240, inside: 230 },
    { reference: 'right', drawn: 'away', outside: 250, inside: 240 },
    { reference: 'left', drawn: 'toward', outside: 250, inside: 240 },
    { reference: 'right', drawn: 'toward', outside: 240, inside: 230 },
  ] as const)(
    'reads to a separate 10" wall at the corner, reference $reference, drawn $drawn',
    ({ reference, drawn, outside, inside }) => {
      const corner = { x: 240, y: 0 }
      const far = { x: 240, y: 100 }
      const other = makeWall({
        id: 'other',
        vertices: drawn === 'away' ? [corner, far] : [far, corner],
        thickness_in: 10,
        reference,
      })
      const reversed = { ...HOST, vertices: [...HOST.vertices].reverse() }

      expect(readings(HOST, 'left', [HOST, other]).east).toBeCloseTo(outside - 100)
      expect(readings(HOST, 'right', [HOST, other]).east).toBeCloseTo(inside - 100)
      expect(readings(reversed, 'right', [reversed, other]).east).toBeCloseTo(outside - 100)
      expect(readings(reversed, 'left', [reversed, other]).east).toBeCloseTo(inside - 100)
    },
  )

  it('measures from the near face of a wall with thickness to the outside corner', () => {
    const chain = makeWall({
      id: 'chain',
      vertices: [
        { x: 0, y: 0 },
        { x: 240, y: 0 },
        { x: 240, y: 120 },
      ],
      thickness_in: 6,
    })

    const gaps = hostOffsetGaps(chain, 0, subjectAt(100), [chain])

    expect(gaps.right?.distanceIn).toBeCloseTo(243 - 101.75)
    expectPointClose(gaps.right?.to ?? { x: NaN, y: NaN }, { x: 243, y: -3 })
    expect(gaps.left?.distanceIn).toBeCloseTo(98.25)
  })

  it.each([
    { name: 'a square corner', arms: [{ x: 240, y: 90 }] },
    { name: 'an open 45° corner', arms: [{ x: 300, y: 60 }] },
    { name: 'an acute 45° corner', arms: [{ x: 180, y: 60 }] },
    {
      name: 'three walls',
      arms: [
        { x: 240, y: 90 },
        { x: 300, y: -60 },
      ],
    },
    {
      name: 'a wall straight on and one across',
      arms: [
        { x: 330, y: 0 },
        { x: 240, y: -90 },
      ],
    },
  ])('ends where the drawn surface ends: $name', ({ arms }) => {
    const others = arms.map((far, index) =>
      makeWall({
        id: `arm-${index}`,
        vertices: [{ x: 240, y: 0 }, far],
        thickness_in: 4 + 3 * index,
        reference: index === 0 ? 'center' : 'left',
      }),
    )
    const walls = [HOST, ...others]
    const drawn = resolveWallNetwork(walls, deriveJoints(walls)).walls.get('host')

    for (const side of ['left', 'right'] as const) {
      expect(readings(HOST, side, walls).east).toBeCloseTo((drawn?.[side].at(-1)?.x ?? NaN) - 100)
    }
  })

  it('passes over a wall that stops at the measured surface from behind', () => {
    // The host's left face is its reference line, where the partition from below ends.
    const host = { ...HOST, reference: 'left' as const }
    const behind = makeWall({
      id: 'behind',
      vertices: [
        { x: 150, y: 90 },
        { x: 150, y: 0 },
      ],
    })

    expect(readings(host, 'left', [host, behind]).east).toBeCloseTo(140)
    expect(readings(host, 'right', [host, behind]).east).toBeCloseTo(48.25)
  })

  it('reads a slanted partition where it meets the measured surface', () => {
    const slanted = makeWall({
      id: 'slanted',
      vertices: [
        { x: 160, y: -3 },
        { x: 260, y: -103 },
      ],
      thickness_in: 4,
    })

    expect(readings(HOST, 'left', [HOST, slanted]).east).toBeCloseTo(60 - 2 * Math.SQRT2)
  })

  it('measures a slanted wall standing on the reference line from where it leaves the surface', () => {
    // From (120, 0) at 45° it comes out of the face y = -3 at x = 123.
    const subject = subjectAt(120, { direction: { x: 1, y: -1 }, offsetIn: 0 })

    const gaps = hostOffsetGaps(HOST, 0, subject, [HOST])

    expect(gaps.left?.distanceIn).toBeCloseTo(123 - 1.75 * Math.SQRT2)
    expect(gaps.left && hostOffsetT(gaps.left, gaps.left.distanceIn)).toBeCloseTo(120)
  })
})

describe('hostOffsetT', () => {
  it('solves the position that makes the chip read the typed value, whatever its anchor', () => {
    const walls = [HOST, crossing('a', 48), crossing('b', 180, 6)]
    for (const anchor of ['near', 'reference', 'far'] as const) {
      const gaps = hostOffsetGaps(HOST, 0, subjectAt(120), walls, {
        anchors: { left: anchor, right: anchor },
      })
      for (const gap of [gaps.left, gaps.right]) {
        if (!gap) throw new Error('expected both chips')
        const t = hostOffsetT(gap, 30)
        const moved = hostOffsetGaps(HOST, 0, subjectAt(t), walls, {
          anchors: { left: anchor, right: anchor },
        })
        expect(moved[gap.side]?.distanceIn).toBeCloseTo(30)
      }
    }
  })
})

describe('nextDimensionAnchor', () => {
  it('cycles near face → reference line → far face → near face', () => {
    expect(nextDimensionAnchor('near')).toBe('reference')
    expect(nextDimensionAnchor('reference')).toBe('far')
    expect(nextDimensionAnchor('far')).toBe('near')
  })
})

describe('hostContactAt', () => {
  it('finds the host segment a point sits on, on its reference line or a face', () => {
    const onFace = hostContactAt({ x: 80, y: -3 }, [HOST], null)
    const onReference = hostContactAt({ x: 80, y: 0 }, [HOST], null)

    expect(onFace).toMatchObject({ segmentIndex: 0, offsetIn: 3 })
    expect(onFace?.wall.id).toBe('host')
    expect(onFace?.t).toBeCloseTo(80)
    expect(onReference?.offsetIn).toBeCloseTo(0)
  })

  it('ignores the excluded wall, points off the wall and the segment ends', () => {
    expect(hostContactAt({ x: 80, y: -3 }, [HOST], 'host')).toBeNull()
    expect(hostContactAt({ x: 80, y: -10 }, [HOST], null)).toBeNull()
    expect(hostContactAt({ x: 0, y: 0 }, [HOST], null)).toBeNull()
  })
})
