import { describe, expect, it } from 'vitest'

import { findClampedAttachments } from '@/engine/clampedAttachments'
import {
  dimensionEndHost,
  placeDimensionEnd,
  releaseDimensionEnd,
  slideDimensionEnd,
} from '@/engine/dimensionEnds'
import type { Dimension, DimensionAnchor } from '@/types/plan'
import { resolveDimension } from '@/utils/geometry'
import { makeDimension, makeDocument, makeWall } from '../helpers/planFactory'

/** The default wall: 10' along +x from the origin. */
const WALLS = [makeWall({ thickness_in: 4 })]
const TOLERANCE_IN = 1 / 16

function segmentAnchor(t: number, side: 'left' | 'right' | null = null): DimensionAnchor {
  return { kind: 'segment', wall_id: 'wall-1', segment_index: 0, t, side }
}

/** From a free point above the wall to a point along it. */
function anchoredDimension(t: number): Dimension {
  return resolveDimension(makeDimension({ p1: { x: 0, y: -50 }, anchor2: segmentAnchor(t) }), WALLS)
}

describe('placeDimensionEnd (spec S8)', () => {
  it('puts the end at the typed point, free even when a wall lies there', () => {
    const dimension = makeDimension({ p1: { x: 0, y: -50 }, p2: { x: 60, y: -50 } })

    const result = placeDimensionEnd(dimension, 2, { x: 60, y: 0 })

    expect(result).toEqual({
      status: 'ok',
      dimension: { ...dimension, p2: { x: 60, y: 0 }, anchor2: null },
    })
  })

  it('refuses a point on the other end', () => {
    expect(placeDimensionEnd(makeDimension(), 1, { x: 120, y: 0 })).toEqual({
      status: 'zero_length',
    })
  })
})

describe('releaseDimensionEnd (spec S8)', () => {
  it('frees the end where it is drawn and leaves the other end alone', () => {
    const dimension = {
      ...anchoredDimension(500),
      anchor1: { kind: 'vertex', wall_id: 'wall-1', vertex_index: 0 } as const,
    }

    const released = releaseDimensionEnd(dimension, 2)

    expect(released.anchor2).toBeNull()
    expect(released.p2).toEqual({ x: 120, y: 0 })
    expect(released.anchor1).toEqual(dimension.anchor1)
  })
})

describe('dimensionEndHost (spec S8)', () => {
  it('reads a clamped end where it is drawn, as the validation list does', () => {
    const dimension = anchoredDimension(500)
    const [finding] = findClampedAttachments(
      makeDocument({ walls: WALLS, dimensions: [dimension] }),
    )

    expect(dimensionEndHost(dimension, 2, WALLS)).toEqual({
      lengthIn: finding.segmentLengthIn,
      t: finding.drawnT,
    })
  })

  it('has nothing to offer for an end that does not slide along a segment', () => {
    const dimension = makeDimension({
      anchor1: { kind: 'vertex', wall_id: 'wall-1', vertex_index: 0 },
    })

    expect(dimensionEndHost(dimension, 1, WALLS)).toBeNull()
    expect(dimensionEndHost(dimension, 2, WALLS)).toBeNull()
    expect(dimensionEndHost(anchoredDimension(30), 2, [])).toBeNull()
  })
})

describe('slideDimensionEnd (spec S8)', () => {
  it('moves the end along its segment and keeps it on the same face', () => {
    const dimension = resolveDimension(
      makeDimension({ p1: { x: 0, y: -50 }, anchor2: segmentAnchor(30, 'left') }),
      WALLS,
    )

    const result = slideDimensionEnd(dimension, 2, 45, WALLS, TOLERANCE_IN)

    expect(result).toEqual({
      status: 'ok',
      dimension: {
        ...dimension,
        p2: { x: 45, y: dimension.p2.y },
        anchor2: segmentAnchor(45, 'left'),
      },
    })
  })

  it.each([-1, 121])('refuses %d", off a 120" segment, instead of clamping it', (t) => {
    expect(slideDimensionEnd(anchoredDimension(30), 2, t, WALLS, TOLERANCE_IN)).toEqual({
      status: 'off_segment',
      lengthIn: 120,
    })
  })

  it('takes the segment length as displayed, rounded up, for its very end', () => {
    const result = slideDimensionEnd(anchoredDimension(30), 2, 120.05, WALLS, TOLERANCE_IN)

    expect(result).toMatchObject({ status: 'ok', dimension: { anchor2: { t: 120 } } })
  })

  it('settles a clamped end, clearing it from the validation list', () => {
    const result = slideDimensionEnd(anchoredDimension(500), 2, 120, WALLS, TOLERANCE_IN)

    if (result.status !== 'ok') throw new Error(result.status)
    expect(
      findClampedAttachments(makeDocument({ walls: WALLS, dimensions: [result.dimension] })),
    ).toEqual([])
  })

  it('refuses to slide onto the other end', () => {
    const dimension = { ...anchoredDimension(30), p1: { x: 60, y: 0 } }

    expect(slideDimensionEnd(dimension, 2, 60, WALLS, TOLERANCE_IN)).toEqual({
      status: 'zero_length',
    })
  })
})
