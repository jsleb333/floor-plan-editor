import type { Dimension, DimensionAnchor, Point, Wall, WallSide } from '@/types/plan'

import { faceJoinAt, wallEndAt } from './network'
import type { ResolvedNetwork } from './network'
import { clampSegmentT, wallSegmentCount, wallSegmentSpan } from './openings'
import { add, distance, dot, normalize, perpendicular, scale, sub } from './vec'
import { wallFaceOffsets } from './wallOutline'

/**
 * Dimension ends anchored to walls (spec S8). An anchored end stores which
 * geometry it was snapped to, never where that geometry is, and is resolved
 * here on every render, exactly like an opening or a wall-mounted device
 * (spec §4.2): moving, stretching or solving the walls carries it along.
 *
 * Four kinds cover every wall point the snap engine offers:
 * - `vertex`: a vertex of the reference polyline (the endpoint snap);
 * - `face_end`: the corner a face makes at a wall end, as the network resolves
 *   it — mitred, butted or teed against whatever the end joins;
 * - `face_corner`: the corner a face makes at a bend, or at any vertex of a closed
 *   wall, `bevel_end` telling the two ends of a bevel apart;
 * - `segment`: `t` inches along a segment's reference line, on that line
 *   (`side: null`: midpoint and projection snaps) or on one face (surface snap).
 */

/**
 * How far, in inches, the point an anchor resolves to may sit from the point
 * the user snapped to. Snap points are computed from the same geometry, so any
 * real miss is a different feature, not rounding.
 */
const ANCHOR_TOLERANCE_IN = 1e-6

type WallLookup = ReadonlyMap<string, Wall> | readonly Wall[]

function wallById(walls: WallLookup, id: string): Wall | undefined {
  if (walls instanceof Map) return walls.get(id)
  return (walls as readonly Wall[]).find((wall) => wall.id === id)
}

function wallList(walls: WallLookup): readonly Wall[] {
  return walls instanceof Map ? [...walls.values()] : (walls as readonly Wall[])
}

/** Signed offset of `side`'s face from the reference line (positive = left of travel). */
function faceOffset(wall: Wall, side: WallSide | null): number {
  if (side === null) return 0
  const [left, right] = wallFaceOffsets(wall.reference, wall.thickness_in)
  return side === 'left' ? left : right
}

/** The point `t` inches along segment `segmentIndex`, clamped onto it, moved onto `side`'s face. */
function pointAlong(
  wall: Wall,
  segmentIndex: number,
  t: number,
  side: WallSide | null,
): Point | null {
  const span = wallSegmentSpan(wall, segmentIndex)
  if (!span) return null
  if (span.lengthIn <= 0) return { ...span.a }
  const u = normalize(sub(span.b, span.a))
  const along = add(span.a, scale(u, clampSegmentT(t, span.lengthIn)))
  return add(along, scale(perpendicular(u), faceOffset(wall, side)))
}

/**
 * The world point a dimension anchor names in the current geometry, or `null`
 * when it names a wall, vertex or segment the plan no longer has (or a face
 * end without a resolved `network` to read it from).
 *
 * A `face_corner` always lands on its face at its vertex, so it never jumps when
 * the bend is straightened or covered by another wall ({@link faceJoinAt}). If
 * the vertex has become a free end of the wall, it is the corner that end makes.
 *
 * @param anchor The anchor to resolve.
 * @param walls The document walls, as a list or keyed by id.
 * @param network The resolved wall network, which is where the corners at wall ends live.
 */
export function resolveDimensionAnchor(
  anchor: DimensionAnchor,
  walls: WallLookup,
  network?: ResolvedNetwork,
): Point | null {
  const wall = wallById(walls, anchor.wall_id)
  if (!wall) return null
  switch (anchor.kind) {
    case 'vertex': {
      const vertex = wall.vertices[anchor.vertex_index]
      return vertex ? { ...vertex } : null
    }
    case 'face_end': {
      const corner = network?.walls.get(wall.id)?.ends[anchor.end]?.[anchor.side]
      return corner ? { ...corner } : null
    }
    case 'face_corner': {
      const end = wallEndAt(wall, anchor.vertex_index)
      if (!end) return faceJoinAt(wall, anchor.vertex_index, anchor.side, anchor.bevel_end)
      const corner = network?.walls.get(wall.id)?.ends[end]?.[anchor.side]
      return corner ? { ...corner } : null
    }
    case 'segment':
      return pointAlong(wall, anchor.segment_index, anchor.t, anchor.side)
  }
}

/**
 * `dimension` with each anchored end replaced by where its anchor is now, the
 * shape every renderer, hit-test and export reads. An anchor that no longer
 * resolves keeps the stored point, which is where the end last was. A
 * dimension with no anchor comes back as the same object.
 */
export function resolveDimension(
  dimension: Dimension,
  walls: WallLookup,
  network?: ResolvedNetwork,
): Dimension {
  if (!dimension.anchor1 && !dimension.anchor2) return dimension
  const p1 = dimension.anchor1 ? resolveDimensionAnchor(dimension.anchor1, walls, network) : null
  const p2 = dimension.anchor2 ? resolveDimensionAnchor(dimension.anchor2, walls, network) : null
  return { ...dimension, p1: p1 ?? dimension.p1, p2: p2 ?? dimension.p2 }
}

/** {@link resolveDimension} over a whole collection, in order. */
export function resolveDimensions(
  dimensions: readonly Dimension[],
  walls: WallLookup,
  network?: ResolvedNetwork,
): Dimension[] {
  return dimensions.map((dimension) => resolveDimension(dimension, walls, network))
}

/**
 * The anchor a dimension end placed at `point` records (spec S8): the most
 * specific wall feature lying exactly there — a reference-line vertex, then a
 * face corner at a wall end, then a visible one at a bend, then a point along a
 * segment's reference line, then a point on one of its faces — or `null` for a
 * point on no wall, which stays free. So where a face on the reference line puts
 * its corner on the bend's vertex, the end follows the vertex.
 *
 * Only an anchor that resolves back onto `point` is returned, so anchoring
 * never moves what the user clicked: a face point past the end of its segment
 * (the overhang of an outer mitre, short of its corner) has no address and stays free.
 *
 * @param point The snapped world point of the end.
 * @param walls The document walls, as a list or keyed by id.
 * @param network The resolved wall network, for the face corners.
 */
export function dimensionAnchorAt(
  point: Point,
  walls: WallLookup,
  network?: ResolvedNetwork,
): DimensionAnchor | null {
  const list = wallList(walls)
  const near = (candidate: Point | null | undefined): boolean =>
    !!candidate && distance(candidate, point) <= ANCHOR_TOLERANCE_IN

  for (const wall of list) {
    const index = wall.vertices.findIndex((vertex) => near(vertex))
    if (index !== -1) return { kind: 'vertex', wall_id: wall.id, vertex_index: index }
  }
  for (const wall of list) {
    const resolved = network?.walls.get(wall.id)
    for (const end of ['start', 'end'] as const) {
      for (const side of ['left', 'right'] as const) {
        if (near(resolved?.ends[end]?.[side])) {
          return { kind: 'face_end', wall_id: wall.id, end, side }
        }
      }
    }
  }
  for (const wall of list) {
    for (const corner of network?.walls.get(wall.id)?.corners ?? []) {
      const anchor: DimensionAnchor = {
        kind: 'face_corner',
        wall_id: wall.id,
        vertex_index: corner.vertexIndex,
        side: corner.side,
        bevel_end: corner.bevelEnd,
      }
      if (near(corner.point) && near(resolveDimensionAnchor(anchor, walls, network))) return anchor
    }
  }
  for (const side of [null, 'left', 'right'] as const) {
    for (const wall of list) {
      const anchor = segmentAnchorAt(point, wall, side)
      if (anchor) return anchor
    }
  }
  return null
}

/** The `segment` anchor on `side` of `wall` that lands exactly on `point`, if any. */
function segmentAnchorAt(point: Point, wall: Wall, side: WallSide | null): DimensionAnchor | null {
  const count = wallSegmentCount(wall)
  for (let segmentIndex = 0; segmentIndex < count; segmentIndex++) {
    const span = wallSegmentSpan(wall, segmentIndex)
    if (!span || span.lengthIn <= 0) continue
    const u = normalize(sub(span.b, span.a))
    const t = dot(sub(point, span.a), u)
    if (t < -ANCHOR_TOLERANCE_IN || t > span.lengthIn + ANCHOR_TOLERANCE_IN) continue
    const clamped = clampSegmentT(t, span.lengthIn)
    const resolved = pointAlong(wall, segmentIndex, clamped, side)
    if (resolved && distance(resolved, point) <= ANCHOR_TOLERANCE_IN) {
      return { kind: 'segment', wall_id: wall.id, segment_index: segmentIndex, t: clamped, side }
    }
  }
  return null
}
