import type { Point, Wall } from '@/types/plan'
import {
  distance,
  dot,
  normalize,
  projectPointOnSegment,
  sub,
  wallSegmentCount,
} from '@/utils/geometry'

/**
 * How far, in inches, a vertex may lie off the line through its neighbours and
 * still be on a straight run: rounding noise, well under anything drawn.
 */
const STRAIGHT_TOLERANCE_IN = 1e-6

/** A wall with some vertices taken out, and where its old addresses now lie. */
export interface StraightenedWall {
  wall: Wall
  /** Indices, in the original wall, of the vertices taken out. */
  dropped: ReadonlySet<number>
  /** The segment and position that hold position `t` of original segment `segment`. */
  place(segment: number, t: number): { segment: number; t: number }
  /** The new index of an original vertex, or -1 for one taken out. */
  vertexIndex(vertex: number): number
}

/**
 * `wall` without the vertices `dropped`, or `null` when that would change it:
 * each must lie on the straight line between the vertices that stay, with the
 * wall running on in the same direction, and the segments it separates must be
 * all locked or all free. An open wall keeps its two ends.
 */
export function straightenWall(wall: Wall, dropped: ReadonlySet<number>): StraightenedWall | null {
  const count = wall.vertices.length
  const kept = wall.vertices.map((_, index) => index).filter((index) => !dropped.has(index))
  if (kept.length < (wall.closed ? 3 : 2)) return null
  if (!wall.closed && (dropped.has(0) || dropped.has(count - 1))) return null

  const neighbour = (vertex: number, step: 1 | -1): number => (vertex + step + count) % count
  const nextKept = (vertex: number, step: 1 | -1): Point => {
    let index = neighbour(vertex, step)
    while (dropped.has(index)) index = neighbour(index, step)
    return wall.vertices[index]
  }
  for (const vertex of dropped) {
    const point = wall.vertices[vertex]
    const incoming = normalize(sub(point, wall.vertices[neighbour(vertex, -1)]))
    const outgoing = normalize(sub(wall.vertices[neighbour(vertex, 1)], point))
    if (dot(incoming, outgoing) <= 0) return null
    const foot = projectPointOnSegment(point, nextKept(vertex, -1), nextKept(vertex, 1))
    if (foot.distance > STRAIGHT_TOLERANCE_IN) return null
  }

  const place = (segment: number, t: number): { segment: number; t: number } => {
    // An address naming no segment keeps naming none.
    if (segment >= wallSegmentCount(wall)) return { segment: segment - dropped.size, t }
    let start = segment
    let along = t
    while (dropped.has(start)) {
      start = neighbour(start, -1)
      along += distance(wall.vertices[start], wall.vertices[neighbour(start, 1)])
    }
    return { segment: kept.indexOf(start), t: along }
  }

  const locked = new Set<number>()
  const free = new Set<number>()
  for (let segment = 0; segment < wallSegmentCount(wall); segment++) {
    const states = wall.locked_segments.includes(segment) ? locked : free
    states.add(place(segment, 0).segment)
  }
  if ([...locked].some((segment) => free.has(segment))) return null

  return {
    wall: {
      ...wall,
      vertices: kept.map((index) => wall.vertices[index]),
      locked_segments: [...locked].sort((a, b) => a - b),
    },
    dropped,
    place,
    vertexIndex: (vertex) => kept.indexOf(vertex),
  }
}
