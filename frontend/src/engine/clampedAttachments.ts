import type { EditorCommand } from '@/engine/commands'
import type { DimensionAnchor, PlanDocument, Point, Wall } from '@/types/plan'
import {
  add,
  clampOpeningT,
  clampSegmentT,
  normalize,
  scale,
  sub,
  wallSegmentSpan,
} from '@/utils/geometry'

/**
 * How far, in inches, an attachment may be drawn from its stored position
 * without being listed: half the finest display precision (1/8"), so rounding
 * noise and a gap no label could show are not findings.
 */
const CLAMP_TOLERANCE_IN = 1 / 16

/** The element a finding is about; a dimension is clamped one end at a time. */
export type ClampedTarget =
  { kind: 'opening' | 'device'; id: string } | { kind: 'dimension'; id: string; end: 1 | 2 }

/** An attachment its host segment is too short for (spec §4.2). */
export interface ClampedAttachment {
  target: ClampedTarget
  /**
   * `clamped`: drawn at the nearest place on the segment instead of its stored
   * position. `does_not_fit`: no place on the segment would do, being an
   * opening wider than it or anything on a segment with no length.
   */
  problem: 'clamped' | 'does_not_fit'
  wallId: string
  segmentIndex: number
  segmentLengthIn: number
  /** Position along the segment as stored, in inches; it comes back if the segment grows. */
  storedT: number
  /** Position along the segment as drawn now, in inches. */
  drawnT: number
  /** The world point of `drawnT` on the reference line. */
  drawnAt: Point
}

/** The parts of a document the findings depend on. */
export type AttachmentCollections = Pick<
  PlanDocument,
  'walls' | 'openings' | 'devices' | 'dimensions'
>

/**
 * Every attachment that is not drawn where the document places it because its
 * wall segment became too short (spec §4.2): openings, wall-mounted devices,
 * then dimension ends anchored along a segment, each in document order.
 *
 * Derived from the document alone. The stored position is kept when a segment
 * shrinks, so lengthening it or moving the element clears the finding, and
 * {@link planAcceptClamp} settles it where it is.
 */
export function findClampedAttachments(document: AttachmentCollections): ClampedAttachment[] {
  const walls = new Map(document.walls.map((wall) => [wall.id, wall]))
  const found: ClampedAttachment[] = []
  const check = (
    target: ClampedTarget,
    address: { wall_id: string; segment_index: number; t: number },
    widthIn = 0,
  ): void => {
    const wall = walls.get(address.wall_id)
    const finding = wall ? clampFinding(target, wall, address, widthIn) : null
    if (finding) found.push(finding)
  }

  for (const opening of document.openings) {
    check({ kind: 'opening', id: opening.id }, opening, opening.width_in)
  }
  for (const device of document.devices) {
    if (device.attachment) check({ kind: 'device', id: device.id }, device.attachment)
  }
  for (const { id, anchor1, anchor2 } of document.dimensions) {
    if (anchor1?.kind === 'segment') check({ kind: 'dimension', id, end: 1 }, anchor1)
    if (anchor2?.kind === 'segment') check({ kind: 'dimension', id, end: 2 }, anchor2)
  }
  return found
}

function clampFinding(
  target: ClampedTarget,
  wall: Wall,
  address: { segment_index: number; t: number },
  widthIn: number,
): ClampedAttachment | null {
  const span = wallSegmentSpan(wall, address.segment_index)
  if (!span) return null
  const fits = span.lengthIn > 0 && widthIn <= span.lengthIn + CLAMP_TOLERANCE_IN
  const drawnT =
    target.kind === 'opening'
      ? clampOpeningT(address.t, widthIn, span.lengthIn)
      : clampSegmentT(address.t, span.lengthIn)
  if (fits && Math.abs(address.t - drawnT) <= CLAMP_TOLERANCE_IN) return null
  return {
    target,
    problem: fits ? 'clamped' : 'does_not_fit',
    wallId: wall.id,
    segmentIndex: address.segment_index,
    segmentLengthIn: span.lengthIn,
    storedT: address.t,
    drawnT,
    drawnAt: add(span.a, scale(normalize(sub(span.b, span.a)), drawnT)),
  }
}

/**
 * The command that accepts a clamped position by storing it (spec §4.2), so
 * nothing drawn moves and a later, longer segment no longer brings the old
 * position back. `null` when `target` is not clamped in `document`, or does not
 * fit its segment at all and so has no position to accept.
 */
export function planAcceptClamp(
  document: PlanDocument,
  target: ClampedTarget,
): EditorCommand | null {
  const finding = findClampedAttachments(document).find((entry) => sameTarget(entry.target, target))
  if (finding?.problem !== 'clamped') return null
  const t = finding.drawnT
  switch (target.kind) {
    case 'opening': {
      const opening = document.openings.find((candidate) => candidate.id === target.id)
      if (!opening) return null
      return { type: 'updateOpening', openingId: opening.id, opening: { ...opening, t } }
    }
    case 'device': {
      const device = document.devices.find((candidate) => candidate.id === target.id)
      if (!device?.attachment) return null
      return {
        type: 'updateDevice',
        deviceId: device.id,
        device: { ...device, attachment: { ...device.attachment, t } },
      }
    }
    case 'dimension': {
      const dimension = document.dimensions.find((candidate) => candidate.id === target.id)
      if (!dimension) return null
      const settle = (anchor: DimensionAnchor | null): DimensionAnchor | null =>
        anchor?.kind === 'segment' ? { ...anchor, t } : anchor
      return {
        type: 'updateDimension',
        dimensionId: dimension.id,
        dimension:
          target.end === 1
            ? { ...dimension, anchor1: settle(dimension.anchor1) }
            : { ...dimension, anchor2: settle(dimension.anchor2) },
      }
    }
  }
}

function sameTarget(a: ClampedTarget, b: ClampedTarget): boolean {
  if (a.kind !== b.kind || a.id !== b.id) return false
  return a.kind !== 'dimension' || b.kind !== 'dimension' || a.end === b.end
}
