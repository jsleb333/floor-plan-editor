import type { Dimension, DimensionAnchor, Point, Wall } from '@/types/plan'
import {
  EPSILON,
  clampSegmentT,
  distance,
  resolveDimensionAnchor,
  wallSegmentSpan,
} from '@/utils/geometry'

/** Which end of a dimension: `p1`/`anchor1` or `p2`/`anchor2`. */
export type DimensionEndIndex = 1 | 2

/** The segment an end slides along, and where on it the end is drawn, both in inches. */
export interface DimensionEndHost {
  lengthIn: number
  t: number
}

/** An edited dimension, ready for one `updateDimension`, or why the edit is refused. */
export type DimensionEndEdit =
  | { status: 'ok'; dimension: Dimension }
  /** Both ends would stand on one point: a dimension of nothing has nothing to draw. */
  | { status: 'zero_length' }
  /** The position is not on the segment, which is `lengthIn` inches long. */
  | { status: 'off_segment'; lengthIn: number }

/*
 * Exact edits of one dimension end (spec S8, §5.9 tier 3). Every function takes
 * the dimension with its ends resolved (`resolveDimension`), since the distance
 * between the ends is judged from where they are now.
 */

/**
 * Puts an end at an exact point.
 *
 * @param anchor What the end follows from then on. Without one it is free, even
 *   with a wall under it: typed coordinates name a place, not a wall, just as a
 *   drag that snaps to the grid leaves the end free.
 */
export function placeDimensionEnd(
  dimension: Dimension,
  end: DimensionEndIndex,
  point: Point,
  anchor: DimensionAnchor | null = null,
): DimensionEndEdit {
  const other = end === 1 ? dimension.p2 : dimension.p1
  if (distance(point, other) <= EPSILON) return { status: 'zero_length' }
  return {
    status: 'ok',
    dimension:
      end === 1
        ? { ...dimension, p1: point, anchor1: anchor }
        : { ...dimension, p2: point, anchor2: anchor },
  }
}

/** Frees an anchored end where it is drawn, so it no longer follows its wall. */
export function releaseDimensionEnd(dimension: Dimension, end: DimensionEndIndex): Dimension {
  return end === 1 ? { ...dimension, anchor1: null } : { ...dimension, anchor2: null }
}

/**
 * The segment an end is anchored along, with the position the end is drawn at
 * (clamped, spec §4.2), or `null` for an end that cannot slide: a free one, one
 * on a vertex or corner, or one whose segment is missing or has no length.
 */
export function dimensionEndHost(
  dimension: Dimension,
  end: DimensionEndIndex,
  walls: readonly Wall[],
): DimensionEndHost | null {
  const anchor = end === 1 ? dimension.anchor1 : dimension.anchor2
  if (anchor?.kind !== 'segment') return null
  const wall = walls.find((candidate) => candidate.id === anchor.wall_id)
  const span = wall ? wallSegmentSpan(wall, anchor.segment_index) : null
  if (!span || span.lengthIn <= 0) return null
  return { lengthIn: span.lengthIn, t: clampSegmentT(anchor.t, span.lengthIn) }
}

/**
 * Moves an end anchored along a segment to `t` inches from the segment's start,
 * on the same face or reference line. A position off the segment is refused
 * rather than clamped, so the value stored is always the value given.
 *
 * @param toleranceIn How far past the segment's end still means the end itself:
 *   the rounding of the length the user read.
 */
export function slideDimensionEnd(
  dimension: Dimension,
  end: DimensionEndIndex,
  t: number,
  walls: readonly Wall[],
  toleranceIn: number,
): DimensionEndEdit {
  const anchor = end === 1 ? dimension.anchor1 : dimension.anchor2
  const host = dimensionEndHost(dimension, end, walls)
  if (anchor?.kind !== 'segment' || !host) return { status: 'off_segment', lengthIn: 0 }
  if (t < 0 || t > host.lengthIn + toleranceIn) {
    return { status: 'off_segment', lengthIn: host.lengthIn }
  }
  const moved = { ...anchor, t: clampSegmentT(t, host.lengthIn) }
  const point = resolveDimensionAnchor(moved, walls)
  return point
    ? placeDimensionEnd(dimension, end, point, moved)
    : { status: 'off_segment', lengthIn: host.lengthIn }
}
