import type { Point, Wall, WallEnd, WallSide } from '@/types/plan'

import { EPSILON, cross, distance, normalize, sub } from '../vec'
import { surfaceFacing } from './faceCorners'
import type { ResolvedNetwork } from './networkGeometry'

/** How far apart two surfaces may end and still make one corner, in inches. */
const SAME_CORNER_IN = 1e-6

/** The corner where one surface of a wall stops, at one of its ends. */
export interface WallEndCorner {
  wallId: string
  end: WallEnd
  side: WallSide
}

/** A wall surface to butt against, by the spine segment it belongs to. */
export interface SurfaceHost {
  wallId: string
  side: WallSide
  segmentIndex: number
}

/**
 * The walls joined to this one at `corner.end` that run another way there, so
 * that the ends mitre and the corner lies between separate walls. Empty at a free
 * end, on a straight run, and where the wall butts against another's body.
 */
export function wallsTurningAt(
  corner: Pick<WallEndCorner, 'wallId' | 'end'>,
  walls: readonly Wall[],
  network: ResolvedNetwork,
): WallEndCorner[] {
  const own = network.walls.get(corner.wallId)?.ends[corner.end]
  const direction = endDirection(walls, corner.wallId, corner.end)
  if (!own || !direction) return []
  const turning: WallEndCorner[] = []
  for (const other of network.walls.values()) {
    if (other.wallId === corner.wallId) continue
    for (const end of ['start', 'end'] as const) {
      const terminus = other.ends[end]
      if (!terminus?.jointIds.some((id) => own.jointIds.includes(id))) continue
      const otherDirection = endDirection(walls, other.wallId, end)
      if (!otherDirection || Math.abs(cross(direction, otherDirection)) <= EPSILON) continue
      for (const side of ['left', 'right'] as const) {
        turning.push({ wallId: other.wallId, end, side })
      }
    }
  }
  return turning
}

/**
 * Which surface a wall leaving the corner between separate walls butts against:
 * of those that stop at that very corner, the one it stands on most squarely, the
 * first wall of the plan on a tie. The counterpart of `cornerHostSegment` for
 * the bends of a single wall, and `null` for the same reason: it leaves none of
 * them outward.
 *
 * @param corner Any one of the wall ends making the corner.
 * @param direction From the corner toward the new wall's body; any length.
 */
export function endCornerHost(
  corner: WallEndCorner,
  walls: readonly Wall[],
  network: ResolvedNetwork,
  direction: Point,
): SurfaceHost | null {
  const point = network.walls.get(corner.wallId)?.ends[corner.end]?.[corner.side]
  if (!point) return null
  const candidates = [corner, ...wallsTurningAt(corner, walls, network)]
  let host: SurfaceHost | null = null
  let squarest = EPSILON
  for (const wall of walls) {
    for (const { wallId, end, side } of candidates) {
      if (wallId !== wall.id) continue
      const terminus = network.walls.get(wallId)?.ends[end]?.[side]
      if (!terminus || distance(terminus, point) > SAME_CORNER_IN) continue
      const segmentIndex = end === 'start' ? 0 : wall.vertices.length - 2
      const outward = surfaceFacing(wall, side, segmentIndex, direction)
      if (outward > squarest + EPSILON) {
        host = { wallId, side, segmentIndex }
        squarest = outward
      }
    }
  }
  return host
}

/** Unit direction of a wall's segment at one end, as drawn. */
function endDirection(walls: readonly Wall[], wallId: string, end: WallEnd): Point | null {
  const vertices = walls.find((wall) => wall.id === wallId)?.vertices
  if (!vertices || vertices.length < 2) return null
  const [a, b] = end === 'start' ? vertices.slice(0, 2) : vertices.slice(-2)
  return normalize(sub(b, a))
}
