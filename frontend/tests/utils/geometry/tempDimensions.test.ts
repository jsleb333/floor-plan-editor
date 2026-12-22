import { describe, expect, it } from 'vitest'

import type { Wall } from '@/types/plan'
import {
  hostContactAt,
  hostOffsetGaps,
  hostOffsetT,
  nextDimensionAnchor,
  parallelFaceGaps,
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
