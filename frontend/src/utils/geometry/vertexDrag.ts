import type { Point } from '@/types/plan'

import { ALLOWED_DIRECTIONS } from './angles'
import { lineIntersection, projectPointOnSegment } from './lines'
import { EPSILON, add, cross, distance, dot, normalize, scale, sub } from './vec'

/** The four distinct constraint LINES among the eight allowed directions (spec S1). */
const LINE_DIRECTIONS: readonly Point[] = ALLOWED_DIRECTIONS.slice(0, 4)

/** How far apart two crossings of one line may sit and still be the same point, in inches. */
const SAME_CROSSING_IN = 1e-6

/**
 * Angle-preserving vertex-drag solver (spec S3): the dragged vertex is
 * constrained so every adjacent segment lies on an allowed 0°/45°/90°
 * direction.
 *
 * With two neighbours the candidates are the intersections of allowed-
 * direction lines through each neighbour; with one neighbour (open chain end)
 * they are the cursor's projections onto the allowed-direction lines through
 * that neighbour. The candidate nearest the cursor wins. With no neighbour
 * the cursor is returned unchanged.
 *
 * @param prev Neighbour vertex before the dragged one (wraps on closed loops), or null at a chain start.
 * @param next Neighbour vertex after the dragged one (wraps on closed loops), or null at a chain end.
 * @param cursor Raw drag cursor in world inches.
 */
export function constrainedVertexPosition(
  prev: Point | null,
  next: Point | null,
  cursor: Point,
): Point {
  if (prev && next) {
    let best: Point | null = null
    let bestDistance = Infinity
    for (const d1 of LINE_DIRECTIONS) {
      for (const d2 of LINE_DIRECTIONS) {
        const candidate = lineIntersection(prev, d1, next, d2)
        if (!candidate) continue
        const gap = distance(candidate, cursor)
        if (gap < bestDistance) {
          best = candidate
          bestDistance = gap
        }
      }
    }
    return best ?? { ...cursor }
  }

  const anchor = prev ?? next
  if (!anchor) return { ...cursor }
  let best: Point = { ...cursor }
  let bestDistance = Infinity
  for (const d of LINE_DIRECTIONS) {
    const candidate = add(anchor, scale(d, dot(sub(cursor, anchor), d)))
    const gap = distance(candidate, cursor)
    if (gap < bestDistance) {
      best = candidate
      bestDistance = gap
    }
  }
  return best
}

/**
 * Where a vertex riding a host wall goes (specs S2a/S3): the point of the host
 * line nearest the cursor that keeps every adjacent segment on an allowed
 * 0°/45°/90° direction. A neighbour on the host line itself allows any point
 * of it, its segment running along the host.
 *
 * Returns `null`, leaving the vertex to {@link constrainedVertexPosition}, when
 * the cursor is farther than `captureIn` from the line, or when no point
 * strictly between its ends keeps the directions.
 *
 * @param prev Neighbour vertex before the dragged one, or null at a chain start.
 * @param next Neighbour vertex after the dragged one, or null at a chain end.
 * @param cursor Raw drag cursor in world inches.
 * @param line The line the vertex stands on, a host segment's reference line or face.
 * @param captureIn How far from the line the cursor may stray before the vertex lets go.
 */
export function constrainedVertexOnLine(
  prev: Point | null,
  next: Point | null,
  cursor: Point,
  line: { a: Point; b: Point },
  captureIn: number,
): Point | null {
  const cursorOnLine = projectPointOnSegment(cursor, line.a, line.b)
  if (cursorOnLine.distance > captureIn) return null
  const lengthIn = distance(line.a, line.b)
  const u = normalize(sub(line.b, line.a))
  const cursorT = cursorOnLine.t * lengthIn

  const neighbours = [prev, next].filter((point) => point !== null)
  const crossings = neighbours
    .filter((point) => Math.abs(cross(u, sub(point, line.a))) > SAME_CROSSING_IN)
    .map((point) => allowedCrossings(point, line.a, u))
  const [first = [cursorT], ...others] = crossings
  const candidates = first
    .filter((t) =>
      others.every((ts) => ts.some((other) => Math.abs(other - t) <= SAME_CROSSING_IN)),
    )
    .filter((t) => t > SAME_CROSSING_IN && t < lengthIn - SAME_CROSSING_IN)
    .map((t) => ({ t, point: add(line.a, scale(u, t)) }))
    .filter(({ point }) => neighbours.every((other) => distance(other, point) > EPSILON))
  if (candidates.length === 0) return null
  return candidates.reduce((best, candidate) =>
    Math.abs(candidate.t - cursorT) < Math.abs(best.t - cursorT) ? candidate : best,
  ).point
}

/** Where the allowed-direction lines through `from` cross a line, in inches along it. */
function allowedCrossings(from: Point, origin: Point, u: Point): number[] {
  return LINE_DIRECTIONS.map((direction) => lineIntersection(origin, u, from, direction))
    .filter((crossing) => crossing !== null)
    .map((crossing) => dot(sub(crossing, origin), u))
}
