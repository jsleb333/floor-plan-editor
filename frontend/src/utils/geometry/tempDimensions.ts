import type { Point, Wall } from '@/types/plan'

import { lineIntersection } from './lines'
import { add, cross, distance, dot, normalize, perpendicular, scale, sub } from './vec'
import { wallFaceOffsets } from './wallOutline'
import type { WallReference } from './wallOutline'

/** Unit-vector cross products below this magnitude count as parallel. */
const PARALLEL_TOLERANCE = 1e-6
/** Minimum shared span (inches) along the subject segment for a face to count as opposite. */
const MIN_OVERLAP_IN = 0.5
/** Gaps smaller than this are the subject's own body or a touching face — not a dimension. */
const MIN_GAP_IN = 1e-6
/** How far off a host line a point may sit and still count as on it, in inches. */
const CONTACT_TOLERANCE_IN = 1e-3
/** Slack for a feature wall to count as reaching the host face, or meeting it within its span. */
const FEATURE_REACH_TOLERANCE_IN = 1e-3
/** Below this the subject runs along the host and has no extent across it. */
const ALONG_HOST_TOLERANCE = 1e-9

/**
 * What a temporary dimension measures from on the wall being placed or dragged
 * (spec S2a): the face nearer the measured feature (the tape-measure default),
 * the reference line, or the face farther from it.
 */
export type DimensionAnchor = 'near' | 'reference' | 'far'

const ANCHOR_CYCLE: readonly DimensionAnchor[] = ['near', 'reference', 'far']

/** The anchor a chip click moves to: near face, reference line, far face, near face again. */
export function nextDimensionAnchor(anchor: DimensionAnchor): DimensionAnchor {
  return ANCHOR_CYCLE[(ANCHOR_CYCLE.indexOf(anchor) + 1) % ANCHOR_CYCLE.length]
}

/** One anchor per chip side. */
export interface ChipAnchors {
  left: DimensionAnchor
  right: DimensionAnchor
}

/** Both chips on the near face: the tape-measure default (spec S2a). */
export const NEAR_FACE_ANCHORS: ChipAnchors = { left: 'near', right: 'near' }

/** One live distance chip (spec S2a): the gap on one side of the dragged segment. */
export interface FaceGap {
  /** Side of the dragged segment's travel direction the neighbour face lies on. */
  side: 'left' | 'right'
  /** Distance in inches from the dragged wall's anchored line to the neighbour's facing face. */
  distanceIn: number
  anchor: DimensionAnchor
  /** The dragged wall's face the chip measures from, for the S1a tint; `null` on the reference line. */
  subjectFace: 'left' | 'right' | null
  /** Chip anchor on the dragged wall's anchored line. */
  from: Point
  /** Chip anchor on the neighbour's facing face. */
  to: Point
}

/** Nearest parallel face gap per side; `null` when no parallel face exists on that side. */
export interface ParallelFaceGaps {
  left: FaceGap | null
  right: FaceGap | null
}

/** The dragged segment plus the wall properties that place its faces (spec S2a). */
export interface GapSubject {
  a: Point
  b: Point
  thicknessIn: number
  reference: WallReference
}

/**
 * Finds the nearest PARALLEL wall face on each side of a dragged segment,
 * measured face to face — from the dragged wall's near face to the
 * neighbour's facing face — like a tape measure between walls (spec S2a),
 * unless `anchors` picks its reference line or far face instead.
 * Other segments of the same wall count (the opposite side of a closed room
 * loop is the common case); the dragged segment and its adjacent segments do
 * not.
 *
 * @param subject The dragged segment and its wall's thickness/reference.
 * @param walls All walls to measure against (the subject's wall included).
 * @param exclude The dragged segment's wall id and segment index.
 * @param anchors What each side's gap measures from on the dragged wall.
 */
export function parallelFaceGaps(
  subject: GapSubject,
  walls: readonly Wall[],
  exclude: { wallId: string; segmentIndex: number },
  anchors: ChipAnchors = NEAR_FACE_ANCHORS,
): ParallelFaceGaps {
  const u = normalize(sub(subject.b, subject.a))
  const p = perpendicular(u)
  const lengthIn = distance(subject.a, subject.b)
  const [ownLeft, ownRight] = wallFaceOffsets(subject.reference, subject.thicknessIn)

  let left: { offset: number; mid: number } | null = null
  let right: { offset: number; mid: number } | null = null

  for (const wall of walls) {
    const segmentCount = wall.closed ? wall.vertices.length : wall.vertices.length - 1
    const [faceLeft, faceRight] = wallFaceOffsets(wall.reference, wall.thickness_in)
    for (let j = 0; j < segmentCount; j++) {
      if (
        wall.id === exclude.wallId &&
        isAdjacentOrSelf(j, exclude.segmentIndex, segmentCount, wall.closed)
      ) {
        continue
      }
      const va = wall.vertices[j]
      const vb = wall.vertices[(j + 1) % wall.vertices.length]
      const uc = normalize(sub(vb, va))
      if (Math.abs(u.x * uc.y - u.y * uc.x) > PARALLEL_TOLERANCE) continue

      for (const offset of [faceLeft, faceRight]) {
        const fa = add(va, scale(perpendicular(uc), offset))
        const fb = add(vb, scale(perpendicular(uc), offset))
        const c = dot(sub(fa, subject.a), p)

        const t0 = dot(sub(fa, subject.a), u)
        const t1 = dot(sub(fb, subject.a), u)
        const lo = Math.max(Math.min(t0, t1), 0)
        const hi = Math.min(Math.max(t0, t1), lengthIn)
        if (hi - lo < MIN_OVERLAP_IN) continue
        const mid = (lo + hi) / 2

        if (c > ownLeft + MIN_GAP_IN) {
          if (!left || c < left.offset) left = { offset: c, mid }
        } else if (c < ownRight - MIN_GAP_IN) {
          if (!right || c > right.offset) right = { offset: c, mid }
        }
      }
    }
  }

  const gap = (side: 'left' | 'right', facing: { offset: number; mid: number }): FaceGap => {
    const anchor = anchors[side]
    const otherSide = side === 'left' ? 'right' : 'left'
    const subjectFace = anchor === 'reference' ? null : anchor === 'near' ? side : otherSide
    const anchorOffset = subjectFace === null ? 0 : subjectFace === 'left' ? ownLeft : ownRight
    const base = add(subject.a, scale(u, facing.mid))
    return {
      side,
      distanceIn: Math.abs(facing.offset - anchorOffset),
      anchor,
      subjectFace,
      from: add(base, scale(p, anchorOffset)),
      to: add(base, scale(p, facing.offset)),
    }
  }
  return { left: left && gap('left', left), right: right && gap('right', right) }
}

function isAdjacentOrSelf(
  index: number,
  excluded: number,
  segmentCount: number,
  closed: boolean,
): boolean {
  if (Math.abs(index - excluded) <= 1) return true
  if (!closed) return false
  const wrap = Math.abs(index - excluded)
  return wrap === segmentCount - 1
}

/** A wall about to stand on (or already standing on) a host segment (spec S2a). */
export interface HostOffsetSubject {
  /** Where its reference line meets the host segment's, in inches from the segment start. */
  t: number
  /** The host face it stands on, as a side of the host segment's travel direction. */
  side: 'left' | 'right'
  /**
   * Its own travel direction, which names its left and right faces; `null`
   * when it is not drawn yet, taken as leaving the host square into `side`.
   */
  direction: Point | null
  /** Zero for a point subject (a device), which has no faces. */
  thicknessIn: number
  reference: WallReference
}

/** One along-host temporary dimension chip (spec S2a). */
export interface HostOffsetGap {
  /** Along the host segment: 'left' toward its start, 'right' toward its end. */
  side: 'left' | 'right'
  /** Distance in inches from the subject's anchored line to the feature's facing face. */
  distanceIn: number
  /** The feature's facing face, in inches along the host segment reference line. */
  featureT: number
  anchor: DimensionAnchor
  /** Along-host shift from `subject.t` to the anchored line, so a typed value can be solved back. */
  anchorShiftIn: number
  /**
   * The subject face the chip measures from, for the S1a tint; `null` on the
   * reference line, and for a point subject, which has no faces.
   */
  subjectFace: 'left' | 'right' | null
  /** Chip anchor at the subject, on the host face it stands on. */
  from: Point
  /** Chip anchor at the feature, on the same host face. */
  to: Point
}

/** Nearest feature per side along the host segment; `null` when the host segment is degenerate. */
export interface HostOffsetGaps {
  left: HostOffsetGap | null
  right: HostOffsetGap | null
}

/** A wall segment to leave out of the feature search. */
export interface SegmentRef {
  wallId: string
  segmentIndex: number
}

/**
 * Temporary dimensions along a host segment (spec S2a): from the subject to
 * the nearest perpendicular feature on each side — a crossing or butting
 * wall's facing face, the host's own adjacent wall at a corner, or failing
 * those the segment's end — measured face to face by default.
 *
 * A feature only counts when it reaches the host face the subject stands on:
 * a partition butting the far face is behind the host, out of the tape's
 * reach. Along the host, the subject's faces sit where they cross the host
 * line, so a wall arriving at 45° is measured where it actually lands.
 *
 * @param host The host wall.
 * @param segmentIndex The host segment the subject stands on.
 * @param subject The wall (or point) being placed.
 * @param walls All walls; the host segment itself is never a feature.
 * @param options Per-side anchors (near face by default) and segments to ignore.
 */
export function hostOffsetGaps(
  host: Wall,
  segmentIndex: number,
  subject: HostOffsetSubject,
  walls: readonly Wall[],
  options: { anchors?: ChipAnchors; exclude?: readonly SegmentRef[] } = {},
): HostOffsetGaps {
  const a = host.vertices[segmentIndex]
  const b = host.vertices[(segmentIndex + 1) % host.vertices.length]
  const lengthIn = a && b ? distance(a, b) : 0
  if (!a || !b || lengthIn <= 0) return { left: null, right: null }
  const u = normalize(sub(b, a))
  const hostLeft = perpendicular(u)
  const [faceLeft, faceRight] = wallFaceOffsets(host.reference, host.thickness_in)
  const faceOffset = subject.side === 'left' ? faceLeft : faceRight
  const anchors = options.anchors ?? NEAR_FACE_ANCHORS
  const onFace = (t: number): Point => add(add(a, scale(u, t)), scale(hostLeft, faceOffset))

  const [first, second] = subjectFaces(subject, u, hostLeft)
  const lo = first.shift <= second.shift ? first : second
  const hi = lo === first ? second : first
  const hasFaces = hi.shift - lo.shift > MIN_GAP_IN

  let leftT = 0
  let rightT = lengthIn
  for (const feature of hostFeatures(host, segmentIndex, subject.side, walls, options.exclude)) {
    if (feature.hi <= subject.t) leftT = Math.max(leftT, feature.hi)
    else if (feature.lo >= subject.t) rightT = Math.min(rightT, feature.lo)
  }

  const gap = (side: 'left' | 'right', featureT: number): HostOffsetGap => {
    const anchor = anchors[side]
    const near = side === 'left' ? lo : hi
    const far = side === 'left' ? hi : lo
    const face = anchor === 'reference' ? null : anchor === 'near' ? near : far
    const anchorShiftIn = face?.shift ?? 0
    const anchorT = subject.t + anchorShiftIn
    return {
      side,
      distanceIn: side === 'left' ? anchorT - featureT : featureT - anchorT,
      featureT,
      anchor,
      anchorShiftIn,
      subjectFace: face && hasFaces ? face.face : null,
      from: onFace(anchorT),
      to: onFace(featureT),
    }
  }
  return { left: gap('left', leftT), right: gap('right', rightT) }
}

/**
 * The subject position that makes `gap` read `typedIn` (spec S2a): its new
 * `t` along the host segment, the measured feature staying where it is.
 */
export function hostOffsetT(gap: HostOffsetGap, typedIn: number): number {
  return gap.side === 'left'
    ? gap.featureT + typedIn - gap.anchorShiftIn
    : gap.featureT - typedIn - gap.anchorShiftIn
}

/** A temporary dimension chip as the overlays draw it (spec S2a). */
export interface DimensionChip {
  side: 'left' | 'right'
  distanceIn: number
  label: string
  from: Point
  to: Point
  /** The chip a typed value applies to (Tab switches, spec S2a). */
  active: boolean
  /**
   * Wall face the measurement anchors on, when it has one — the dragged
   * segment's face, or the placed wall's face for an along-host chip — so the
   * chip carries that face's S1a tint. Null for the reference line and for
   * device chips, which have no face identity.
   */
  faceSide: 'left' | 'right' | null
  /** What the chip measures from, which A or a click cycles; null when it cannot cycle. */
  anchor: DimensionAnchor | null
}

const ANCHOR_SUFFIX: Record<DimensionAnchor, string> = {
  near: '',
  reference: ' · ref',
  far: ' · far',
}

/**
 * The chips for the gaps of a wall being placed or dragged, the `active` side
 * highlighted and any chip not on the near face labelled with what it measures
 * from.
 *
 * @param format Formats a length in inches for the label.
 */
export function anchoredChips(
  gaps: HostOffsetGaps | ParallelFaceGaps,
  active: 'left' | 'right',
  format: (inches: number) => string,
): DimensionChip[] {
  const chips: DimensionChip[] = []
  for (const gap of [gaps.left, gaps.right]) {
    if (!gap) continue
    chips.push({
      side: gap.side,
      distanceIn: gap.distanceIn,
      label: format(gap.distanceIn) + ANCHOR_SUFFIX[gap.anchor],
      from: gap.from,
      to: gap.to,
      active: gap.side === active,
      faceSide: gap.subjectFace,
      anchor: gap.anchor,
    })
  }
  return chips
}

/** Where a point sits on a host wall segment, along it and across it. */
export interface HostContact {
  wall: Wall
  segmentIndex: number
  /** Inches along the segment's reference line from its start vertex. */
  t: number
  /** Signed offset from the reference line, positive left of travel: 0 or one of the face offsets. */
  offsetIn: number
}

/**
 * The wall segment `point` sits on — its reference line or one of its faces —
 * strictly between the segment's ends (an end is a corner, not a place along
 * a host). Tells whether a dragged vertex stands on a host wall (spec S2a).
 *
 * @param point The point to test.
 * @param walls Candidate hosts.
 * @param excludeWallId A wall that never hosts (the point's own), or `null`.
 */
export function hostContactAt(
  point: Point,
  walls: readonly Wall[],
  excludeWallId: string | null,
): HostContact | null {
  for (const wall of walls) {
    if (wall.id === excludeWallId) continue
    const [faceLeft, faceRight] = wallFaceOffsets(wall.reference, wall.thickness_in)
    const segmentCount = wall.closed ? wall.vertices.length : wall.vertices.length - 1
    for (let i = 0; i < segmentCount; i++) {
      const a = wall.vertices[i]
      const b = wall.vertices[(i + 1) % wall.vertices.length]
      const lengthIn = distance(a, b)
      if (lengthIn <= 0) continue
      const u = normalize(sub(b, a))
      const t = dot(sub(point, a), u)
      if (t <= CONTACT_TOLERANCE_IN || t >= lengthIn - CONTACT_TOLERANCE_IN) continue
      const offset = dot(sub(point, a), perpendicular(u))
      const line = [0, faceLeft, faceRight].find(
        (candidate) => Math.abs(offset - candidate) <= CONTACT_TOLERANCE_IN,
      )
      if (line !== undefined) return { wall, segmentIndex: i, t, offsetIn: line }
    }
  }
  return null
}

/** The line a contact sits on: the host segment's reference line, or the face it is on. */
export function hostContactLine(contact: HostContact): { a: Point; b: Point } {
  const { vertices } = contact.wall
  const a = vertices[contact.segmentIndex]
  const b = vertices[(contact.segmentIndex + 1) % vertices.length]
  const across = scale(perpendicular(normalize(sub(b, a))), contact.offsetIn)
  return { a: add(a, across), b: add(b, across) }
}

/** The subject's two faces as along-host shifts from where its reference line meets the host. */
function subjectFaces(
  subject: HostOffsetSubject,
  u: Point,
  hostLeft: Point,
): [{ face: 'left'; shift: number }, { face: 'right'; shift: number }] {
  const direction = subject.direction ?? (subject.side === 'left' ? hostLeft : scale(hostLeft, -1))
  // A face at signed offset `o` from the subject's reference line meets the
  // host line `o / (u·n)` along it, `n` being the subject's left normal.
  const across = dot(u, perpendicular(normalize(direction)))
  const [offsetLeft, offsetRight] = wallFaceOffsets(subject.reference, subject.thicknessIn)
  const shift = (offset: number): number =>
    Math.abs(across) <= ALONG_HOST_TOLERANCE ? 0 : offset / across
  return [
    { face: 'left', shift: shift(offsetLeft) },
    { face: 'right', shift: shift(offsetRight) },
  ]
}

/**
 * Along-host intervals `[lo, hi]` covered by the walls standing across the
 * host segment on `side`: every non-parallel segment whose reference line meets
 * the host's within its span and that reaches the host face on that side.
 */
function hostFeatures(
  host: Wall,
  segmentIndex: number,
  side: 'left' | 'right',
  walls: readonly Wall[],
  exclude: readonly SegmentRef[] = [],
): { lo: number; hi: number }[] {
  const a = host.vertices[segmentIndex]
  const b = host.vertices[(segmentIndex + 1) % host.vertices.length]
  const lengthIn = distance(a, b)
  const u = normalize(sub(b, a))
  const outward = side === 'left' ? perpendicular(u) : scale(perpendicular(u), -1)
  const [hostLeft, hostRight] = wallFaceOffsets(host.reference, host.thickness_in)
  const face = side === 'left' ? hostLeft : -hostRight

  const features: { lo: number; hi: number }[] = []
  for (const wall of walls) {
    const segmentCount = wall.closed ? wall.vertices.length : wall.vertices.length - 1
    const [faceLeft, faceRight] = wallFaceOffsets(wall.reference, wall.thickness_in)
    for (let j = 0; j < segmentCount; j++) {
      if (wall.id === host.id && j === segmentIndex) continue
      if (exclude.some((ref) => ref.wallId === wall.id && ref.segmentIndex === j)) continue
      const va = wall.vertices[j]
      const vb = wall.vertices[(j + 1) % wall.vertices.length]
      if (distance(va, vb) <= 0) continue
      const uc = normalize(sub(vb, va))
      if (Math.abs(cross(u, uc)) < PARALLEL_TOLERANCE) continue
      const meet = lineIntersection(a, u, va, uc)
      if (!meet) continue
      const tMeet = dot(sub(meet, a), u)
      if (tMeet < -FEATURE_REACH_TOLERANCE_IN || tMeet > lengthIn + FEATURE_REACH_TOLERANCE_IN) {
        continue
      }
      // It must reach the host face on the measured side, from neither behind nor beyond.
      const ha = dot(sub(va, a), outward)
      const hb = dot(sub(vb, a), outward)
      if (Math.min(ha, hb) > face + FEATURE_REACH_TOLERANCE_IN) continue
      if (Math.max(ha, hb) < face - FEATURE_REACH_TOLERANCE_IN) continue

      const faceTs: number[] = []
      for (const offset of [faceLeft, faceRight]) {
        const hit = lineIntersection(a, u, add(va, scale(perpendicular(uc), offset)), uc)
        if (hit) faceTs.push(dot(sub(hit, a), u))
      }
      if (faceTs.length === 2) features.push({ lo: Math.min(...faceTs), hi: Math.max(...faceTs) })
    }
  }
  return features
}
