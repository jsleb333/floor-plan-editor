import { describe, expect, it } from 'vitest'

import {
  AUTO_CURVE_FACTOR,
  autoCurveControlPoints,
  followEndpoints,
  sampleWirePoints,
  wireHitDistance,
  wirePathData,
} from '@/utils/geometry'

describe('autoCurveControlPoints', () => {
  it('places control points at 1/3 and 2/3, offset 15% to the left, deterministically', () => {
    const from = { x: 0, y: 0 }
    const to = { x: 120, y: 0 }
    const [c1, c2] = autoCurveControlPoints(from, to)

    // Left of an east-bound walk is up-screen (negative y) in y-down space.
    const offset = 120 * AUTO_CURVE_FACTOR
    expect(c1).toEqual({ x: 40, y: -offset })
    expect(c2).toEqual({ x: 80, y: -offset })
    // Deterministic: same inputs, same output.
    expect(autoCurveControlPoints(from, to)).toEqual([c1, c2])
  })

  it('collapses to the source for a zero-length span', () => {
    const from = { x: 5, y: 5 }
    expect(autoCurveControlPoints(from, { ...from })).toEqual([from, from])
  })
})

describe('wirePathData', () => {
  it('emits a single cubic for the canonical two control points', () => {
    const path = wirePathData(
      { x: 0, y: 0 },
      [
        { x: 40, y: -18 },
        { x: 80, y: -18 },
      ],
      { x: 120, y: 0 },
    )
    expect(path).toBe('M 0 0 C 40 -18 80 -18 120 0')
  })

  it('falls back to a Catmull-Rom spline for other control-point counts', () => {
    const path = wirePathData({ x: 0, y: 0 }, [{ x: 60, y: 20 }], { x: 120, y: 0 })
    expect(path.startsWith('M 0 0 C')).toBe(true)
    // One interior point → two cubic segments through the spline vertices.
    expect(path.match(/C/g)?.length).toBe(2)
  })
})

describe('wireHitDistance', () => {
  const from = { x: 0, y: 0 }
  const to = { x: 120, y: 0 }
  const controlPoints = autoCurveControlPoints(from, to)

  it('is near zero for a point on the sampled curve', () => {
    const mid = sampleWirePoints(from, controlPoints, to, 24)[12]
    expect(wireHitDistance(mid, from, controlPoints, to)).toBeLessThan(1)
  })

  it('grows with distance from the curve', () => {
    const near = wireHitDistance({ x: 60, y: -18 }, from, controlPoints, to)
    const far = wireHitDistance({ x: 60, y: -60 }, from, controlPoints, to)
    expect(far).toBeGreaterThan(near)
  })
})

describe('followEndpoints', () => {
  const controlPoints = [
    { x: 40, y: -18 },
    { x: 80, y: -18 },
  ]

  function expectPointsClose(actual: { x: number; y: number }[], expected: typeof actual): void {
    expect(actual).toHaveLength(expected.length)
    actual.forEach((point, index) => {
      expect(point.x).toBeCloseTo(expected[index].x, 9)
      expect(point.y).toBeCloseTo(expected[index].y, 9)
    })
  }

  it('translates the control points when both ends move by the same offset', () => {
    const moved = followEndpoints(
      controlPoints,
      { from: { x: 0, y: 0 }, to: { x: 120, y: 0 } },
      { from: { x: 10, y: 5 }, to: { x: 130, y: 5 } },
    )
    expectPointsClose(moved, [
      { x: 50, y: -13 },
      { x: 90, y: -13 },
    ])
  })

  it('rotates and scales about the fixed end when only one end moves', () => {
    // The far end swings from (120, 0) to (0, 240): a quarter turn clockwise
    // on screen (y down) about the origin, and twice the span.
    const moved = followEndpoints(
      controlPoints,
      { from: { x: 0, y: 0 }, to: { x: 120, y: 0 } },
      { from: { x: 0, y: 0 }, to: { x: 0, y: 240 } },
    )
    expectPointsClose(moved, [
      { x: 36, y: 80 },
      { x: 36, y: 160 },
    ])
  })

  it('leaves the control points untouched when neither end moves', () => {
    const before = { from: { x: 0, y: 0 }, to: { x: 120, y: 0 } }
    expect(followEndpoints(controlPoints, before, before)).toEqual(controlPoints)
  })

  it('falls back to translating by the moved end when the old ends coincide', () => {
    const moved = followEndpoints(
      controlPoints,
      { from: { x: 0, y: 0 }, to: { x: 0, y: 0 } },
      { from: { x: 0, y: 0 }, to: { x: 30, y: -10 } },
    )
    expectPointsClose(moved, [
      { x: 70, y: -28 },
      { x: 110, y: -28 },
    ])
  })
})
