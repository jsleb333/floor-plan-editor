import { expect } from 'vitest'

import type { PlanDocument, Point } from '@/types/plan'
import {
  boundsOfRings,
  deviceWorldPlacement,
  distance,
  doorFigure,
  lerp,
  openingWorldRect,
  pointInPolygon,
  pointInRings,
  projectPointOnSegment,
  resolveDimension,
  resolveWallNetwork,
} from '@/utils/geometry'
import type { ResolvedNetwork } from '@/utils/geometry'

/** Grid step of the body sampling, in inches; deliberately off any round number. */
const SAMPLE_STEP_IN = 0.73
/**
 * Offsets of the sampling grid, different per axis so no sample sits exactly on
 * an axis-aligned edge or on a 45° mitre seam between two bodies.
 */
const SAMPLE_PHASE_X_IN = 0.131
const SAMPLE_PHASE_Y_IN = 0.377
/** How far two drawn points may differ and still be the same point. */
const SAME_POINT_IN = 1e-6
/** Samples taken along each outline segment, ends excluded. */
const STROKE_SAMPLES = 9

/**
 * Asserts two documents DRAW their walls identically, however the walls are
 * split into records: the filled bodies cover the same area (sampled on a fine
 * grid, bevel gaps included) and the stroked outlines are the same lines.
 */
export function expectSameWallDrawing(before: PlanDocument, after: PlanDocument): void {
  const networkBefore = resolveWallNetwork(before.walls, before.joints)
  const networkAfter = resolveWallNetwork(after.walls, after.joints)
  expect(bodyMismatches(networkBefore, networkAfter)).toEqual([])
  expect(strokesMissingFrom(networkBefore, networkAfter)).toEqual([])
  expect(strokesMissingFrom(networkAfter, networkBefore)).toEqual([])
}

/**
 * Asserts every opening, device and dimension of `before` is drawn at the same
 * place in `after`: opening rectangles and door figures, device anchors and
 * footprints, the two measured ends of each dimension. Compared as point sets,
 * since reversing a host wall reorders the corners.
 */
export function expectSameAttachmentDrawing(before: PlanDocument, after: PlanDocument): void {
  for (const opening of before.openings) {
    const moved = after.openings.find((candidate) => candidate.id === opening.id)
    const hostBefore = before.walls.find((wall) => wall.id === opening.wall_id)
    const hostAfter = after.walls.find((wall) => wall.id === moved?.wall_id)
    if (!moved || !hostBefore || !hostAfter) throw new Error(`opening ${opening.id} lost its host`)
    expectSamePoints(
      openingWorldRect(hostAfter, moved) ?? [],
      openingWorldRect(hostBefore, opening) ?? [],
    )
    expectSameSegments(
      figureSegments(doorFigure(hostAfter, moved)),
      figureSegments(doorFigure(hostBefore, opening)),
    )
  }
  for (const device of before.devices) {
    const moved = after.devices.find((candidate) => candidate.id === device.id)
    if (!moved) throw new Error(`device ${device.id} disappeared`)
    const placedBefore = deviceWorldPlacement(device, before.walls)
    const placedAfter = deviceWorldPlacement(moved, after.walls)
    if (!placedBefore || !placedAfter) throw new Error(`device ${device.id} is not placed`)
    expectSamePoint(placedAfter.position, placedBefore.position)
    expect(normalizedDegrees(placedAfter.angleDeg)).toBeCloseTo(
      normalizedDegrees(placedBefore.angleDeg),
      9,
    )
    expectSamePoints(placedAfter.footprintRect ?? [], placedBefore.footprintRect ?? [])
  }
  const networkBefore = resolveWallNetwork(before.walls, before.joints)
  const networkAfter = resolveWallNetwork(after.walls, after.joints)
  for (const dimension of before.dimensions) {
    const moved = after.dimensions.find((candidate) => candidate.id === dimension.id)
    if (!moved) throw new Error(`dimension ${dimension.id} disappeared`)
    const drawnBefore = resolveDimension(dimension, before.walls, networkBefore)
    const drawnAfter = resolveDimension(moved, after.walls, networkAfter)
    expectSamePoint(drawnAfter.p1, drawnBefore.p1)
    expectSamePoint(drawnAfter.p2, drawnBefore.p2)
  }
}

function bodyMismatches(a: ResolvedNetwork, b: ResolvedNetwork): Point[] {
  const bounds = boundsOfRings([...a.walls.values()].flatMap((wall) => wall.rings))
  if (!bounds) return []
  const mismatches: Point[] = []
  for (let x = bounds.minX - 1 + SAMPLE_PHASE_X_IN; x <= bounds.maxX + 1; x += SAMPLE_STEP_IN) {
    for (let y = bounds.minY - 1 + SAMPLE_PHASE_Y_IN; y <= bounds.maxY + 1; y += SAMPLE_STEP_IN) {
      const point = { x, y }
      if (drawnAt(a, point) !== drawnAt(b, point)) mismatches.push(point)
    }
  }
  return mismatches
}

function drawnAt(network: ResolvedNetwork, point: Point): boolean {
  for (const wall of network.walls.values()) {
    if (pointInRings(point, wall.rings)) return true
  }
  return network.gaps.some((gap) => pointInPolygon(point, gap.points))
}

function strokeSegments(network: ResolvedNetwork): [Point, Point][] {
  const segments: [Point, Point][] = []
  for (const wall of network.walls.values()) {
    for (const stroke of wall.strokes) {
      for (let i = 0; i + 1 < stroke.length; i++) segments.push([stroke[i], stroke[i + 1]])
    }
  }
  return segments
}

/** Points sampled along `from`'s outline that lie on no outline segment of `to`. */
function strokesMissingFrom(from: ResolvedNetwork, to: ResolvedNetwork): Point[] {
  const targets = strokeSegments(to)
  const missing: Point[] = []
  for (const [a, b] of strokeSegments(from)) {
    for (let i = 1; i <= STROKE_SAMPLES; i++) {
      const point = lerp(a, b, i / (STROKE_SAMPLES + 1))
      const onTarget = targets.some(
        ([c, d]) => projectPointOnSegment(point, c, d).distance <= SAME_POINT_IN,
      )
      if (!onTarget) missing.push(point)
    }
  }
  return missing
}

function figureSegments(figure: ReturnType<typeof doorFigure>): [Point, Point][] {
  if (!figure) return []
  const segments: [Point, Point][] = []
  for (const stroke of figure.strokes) {
    for (let i = 0; i + 1 < stroke.points.length; i++) {
      segments.push([stroke.points[i], stroke.points[i + 1]])
    }
    if (stroke.arc) segments.push([stroke.points[stroke.points.length - 1], stroke.arc.to])
  }
  return segments
}

function normalizedDegrees(degrees: number): number {
  return ((degrees % 360) + 360) % 360
}

function expectSamePoint(actual: Point, expected: Point): void {
  expect(distance(actual, expected)).toBeLessThanOrEqual(SAME_POINT_IN)
}

function expectSamePoints(actual: readonly Point[], expected: readonly Point[]): void {
  expect(actual).toHaveLength(expected.length)
  for (const point of expected) {
    expect(actual.some((candidate) => distance(candidate, point) <= SAME_POINT_IN)).toBe(true)
  }
}

function expectSameSegments(
  actual: readonly [Point, Point][],
  expected: readonly [Point, Point][],
): void {
  expect(actual).toHaveLength(expected.length)
  for (const [a, b] of expected) {
    const found = actual.some(
      ([c, d]) =>
        (distance(a, c) <= SAME_POINT_IN && distance(b, d) <= SAME_POINT_IN) ||
        (distance(a, d) <= SAME_POINT_IN && distance(b, c) <= SAME_POINT_IN),
    )
    expect(found).toBe(true)
  }
}
