import type { BevelEnd, Point, Wall, WallEnd, WallSide } from '@/types/plan'

import { EPSILON, cross, distance, dot, normalize, perpendicular, scale, sub } from '../vec'
import { isFoldedRing, joinAt, segmentDirections, wallFaceOffsets } from '../wallOutline'
import type { WallGeometry } from './endFrame'

/** A corner a wall's surface makes at a bend of its own chain. */
export interface FaceCorner {
  side: WallSide
  point: Point
  /**
   * The spine segments whose surface ends here: the arriving and departing ones
   * for a mitre, in that order, and the only one for each end of a bevel.
   */
  segments: readonly number[]
  /** The bend, as an index in the wall's stored vertices. */
  vertexIndex: number
  /** Which end of a bevel it is; always `arriving` for a mitre, which has one corner. */
  bevelEnd: BevelEnd
}

/**
 * The corners a wall's two surfaces make at its bends: every turning interior
 * vertex, and every turning vertex of a ring. The corners at a chain's free ends
 * are not here; they depend on joints and live on `ResolvedWall.ends`.
 *
 * A vertex on a straight run turns nothing and is skipped. Past the mitre limit
 * the convex side is bevelled and yields both ends of the bevel; the matching
 * points on the concave side lie inside the wall's own body and are skipped.
 */
export function faceCornersOf(geometry: WallGeometry): FaceCorner[] {
  const { points, closed } = geometry.spine
  if (points.length < 3) return []
  const directions = segmentDirections(points, closed)
  const [left, right] = wallFaceOffsets(geometry.wall.reference, geometry.wall.thickness_in)

  const corners: FaceCorner[] = []
  const last = closed ? points.length : points.length - 1
  for (let i = closed ? 0 : 1; i < last; i++) {
    const arriving = (i + directions.length - 1) % directions.length
    const turn = cross(directions[arriving], directions[i])
    const straight = Math.abs(turn) <= EPSILON
    if (straight && dot(directions[arriving], directions[i]) > 0) continue

    // The spine keeps the stored points themselves, less the repeated ones.
    const vertexIndex = geometry.wall.vertices.indexOf(points[i])
    for (const side of ['left', 'right'] as const) {
      const offset = side === 'left' ? left : right
      const join = joinAt(points[i], directions[arriving], directions[i], offset)
      if (join.length === 1) {
        corners.push({
          side,
          point: join[0],
          segments: [arriving, i],
          vertexIndex,
          bevelEnd: 'arriving',
        })
        continue
      }
      // A right turn (positive in y-down space) is convex on the left.
      const concave = !straight && side === (turn > 0 ? 'right' : 'left')
      if (concave) continue
      corners.push({
        side,
        point: join[0],
        segments: [arriving],
        vertexIndex,
        bevelEnd: 'arriving',
      })
      corners.push({ side, point: join[1], segments: [i], vertexIndex, bevelEnd: 'departing' })
    }
  }
  return corners
}

/**
 * Where one surface of a wall joins at a stored vertex, or `null` when the wall
 * has no such vertex or stops there (see {@link wallEndAt}).
 *
 * Total where {@link faceCornersOf} is selective, so something held on a corner
 * keeps a place when the corner goes: on a straight run it is the surface beside
 * the vertex, and on the concave side of a bevel the end of that surface, inside
 * the body. Whether another wall covers it makes no difference.
 *
 * @param bevelEnd Which corner past the mitre limit; ignored at a mitre.
 */
export function faceJoinAt(
  wall: Wall,
  vertexIndex: number,
  side: WallSide,
  bevelEnd: BevelEnd,
): Point | null {
  const vertex = wall.vertices[vertexIndex]
  const previous = distinctNeighbour(wall, vertexIndex, -1)
  const next = distinctNeighbour(wall, vertexIndex, 1)
  if (!vertex || !previous || !next) return null
  const [left, right] = wallFaceOffsets(wall.reference, wall.thickness_in)
  const join = joinAt(
    vertex,
    normalize(sub(vertex, previous)),
    normalize(sub(next, vertex)),
    side === 'left' ? left : right,
  )
  return bevelEnd === 'arriving' ? join[0] : join[join.length - 1]
}

/** Which free end of `wall` a stored vertex is, or `null` for a bend, a ring or no vertex at all. */
export function wallEndAt(wall: Wall, vertexIndex: number): WallEnd | null {
  const hasPrevious = distinctNeighbour(wall, vertexIndex, -1) !== null
  const hasNext = distinctNeighbour(wall, vertexIndex, 1) !== null
  if (hasPrevious === hasNext) return null
  return hasNext ? 'start' : 'end'
}

/** The nearest vertex before or after `vertexIndex` that is not at the same point, around a ring. */
function distinctNeighbour(wall: Wall, vertexIndex: number, step: 1 | -1): Point | null {
  const { vertices } = wall
  const vertex = vertices[vertexIndex]
  if (!vertex) return null
  const ring = wall.closed || isFoldedRing(wall)
  for (let walked = 1; walked < vertices.length; walked++) {
    const index = vertexIndex + step * walked
    if (!ring && (index < 0 || index >= vertices.length)) return null
    const candidate = vertices[(index + vertices.length) % vertices.length]
    if (distance(candidate, vertex) > EPSILON) return candidate
  }
  return null
}

/**
 * How squarely a wall running along `direction` leaves one surface of a segment:
 * 1 at a right angle to it, 0 along it or for a missing segment, negative into
 * the wall's own body.
 */
export function surfaceFacing(
  wall: Wall,
  side: WallSide,
  segment: number,
  direction: Point,
): number {
  const a = wall.vertices[segment]
  const b = wall.vertices[(segment + 1) % wall.vertices.length]
  if (!a || !b) return 0
  const normal = perpendicular(normalize(sub(b, a)))
  return dot(normalize(direction), side === 'left' ? normal : scale(normal, -1))
}

/**
 * Which segment a wall leaving a face corner along `direction` butts against:
 * the one whose surface it stands on most squarely, the lower index on a tie.
 *
 * `null` when it leaves neither surface outward (it runs along one or through
 * the body): a T recorded there would be false from the start, and the
 * constraint step would drag the end to the opposite surface.
 *
 * @param wall The wall that owns the corner.
 * @param corner The side and segments of the corner.
 * @param direction From the corner toward the new wall's body; any length.
 */
export function cornerHostSegment(
  wall: Wall,
  corner: Pick<FaceCorner, 'side' | 'segments'>,
  direction: Point,
): number | null {
  let host: number | null = null
  let squarest = EPSILON
  for (const segment of [...corner.segments].sort((a, b) => a - b)) {
    const outward = surfaceFacing(wall, corner.side, segment, direction)
    if (outward > squarest + EPSILON) {
      host = segment
      squarest = outward
    }
  }
  return host
}
