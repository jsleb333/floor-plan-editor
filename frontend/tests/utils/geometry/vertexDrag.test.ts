import { describe, expect, it } from 'vitest'

import type { Point } from '@/types/plan'
import { constrainedVertexOnLine, constrainedVertexPosition } from '@/utils/geometry'
import { expectPointClose } from './helpers'

describe('constrainedVertexPosition', () => {
  it('snaps to the intersection of allowed-direction lines through both neighbours', () => {
    // Horizontal line through prev (y=0) meets vertical line through next (x=100).
    const position = constrainedVertexPosition({ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 98, y: 2 })
    expectPointClose(position, { x: 100, y: 0 })
  })

  it('picks a diagonal intersection when the cursor favours it', () => {
    // Prev horizontal (y=0) meets the anti-diagonal through next (y = 200 - x) at (200, 0):
    // the prev segment stays at 0° and the next segment lands on 45°.
    const position = constrainedVertexPosition(
      { x: 0, y: 0 },
      { x: 100, y: 100 },
      { x: 160, y: -10 },
    )
    expectPointClose(position, { x: 200, y: 0 })
  })

  it('projects onto the nearest allowed line through the single neighbour at a chain end', () => {
    const horizontal = constrainedVertexPosition({ x: 0, y: 0 }, null, { x: 80, y: 3 })
    expectPointClose(horizontal, { x: 80, y: 0 })

    const diagonal = constrainedVertexPosition(null, { x: 0, y: 0 }, { x: 50, y: 49 })
    expectPointClose(diagonal, { x: 49.5, y: 49.5 })
  })

  it('returns the cursor unchanged with no neighbours', () => {
    expectPointClose(constrainedVertexPosition(null, null, { x: 7, y: 9 }), { x: 7, y: 9 })
  })
})

describe('constrainedVertexOnLine', () => {
  const LINE = { a: { x: 0, y: 0 }, b: { x: 200, y: 0 } }

  function along(prev: Point | null, next: Point | null, cursor: Point, line = LINE): Point | null {
    return constrainedVertexOnLine(prev, next, cursor, line, 5)
  }

  it('picks the crossing of an allowed direction nearest the cursor', () => {
    const inner = { x: 100, y: 60 }

    expect(along(null, inner, { x: 120, y: 4 })).toEqual({ x: 100, y: 0 })
    expect(along(null, inner, { x: 140, y: -4 })?.x).toBeCloseTo(160)
    expect(along(inner, null, { x: 60, y: 0 })?.x).toBeCloseTo(40)
  })

  it('gives the same point whichever way the line runs', () => {
    const reversed = { a: LINE.b, b: LINE.a }

    const position = along(null, { x: 100, y: 60 }, { x: 140, y: 4 }, reversed)

    expect(position?.x).toBeCloseTo(160)
    expect(position?.y).toBeCloseTo(0)
  })

  it('needs both adjacent segments on allowed directions', () => {
    // From (100, 60) the line is reached at 40, 100 and 160; from (180, 80) at 100 and 180.
    const position = along({ x: 100, y: 60 }, { x: 180, y: 80 }, { x: 150, y: 0 })

    expect(position?.x).toBeCloseTo(100)
    expect(along({ x: 100, y: 60 }, { x: 170, y: 33 }, { x: 150, y: 0 })).toBeNull()
  })

  it('slides freely when the only neighbour is on the line too', () => {
    expect(along({ x: 20, y: 0 }, null, { x: 133, y: 2 })).toEqual({ x: 133, y: 0 })
  })

  it('lets go beyond the capture distance and past the ends', () => {
    const inner = { x: 100, y: 60 }

    expect(along(null, inner, { x: 100, y: 6 })).toBeNull()
    expect(along(null, inner, { x: 206, y: 0 })).toBeNull()
  })
})
