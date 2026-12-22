import type { Wall } from '@/types/plan'
import { refoldVertices, segmentCountOf, setSegmentLength, unfoldRing } from '@/utils/geometry'
import { formatFeetInches, parseFeetInches } from '@/utils/units'

/** Why a segment edit left the wall as it was, worded for the user (specs S3b/S3c). */
export interface SegmentEditRefusal {
  /** `info` for a loop's misclosure, which is a finding rather than a mistake. */
  severity: 'error' | 'info'
  message: string
  /** Locked segments standing in the way, to highlight on the canvas. */
  blockingSegments: number[]
}

export type SegmentLengthEdit =
  { ok: true; wall: Wall } | { ok: false; refusal: SegmentEditRefusal }

/** The refusal for changing the length of a segment that is itself locked. */
export function lockedSegmentRefusal(segmentIndex: number): SegmentEditRefusal {
  return {
    severity: 'error',
    message: `Segment ${segmentIndex + 1} is locked. Unlock it to change its length.`,
    blockingSegments: [segmentIndex],
  }
}

/**
 * Sets one segment of a wall to a typed length (spec S3b), or says why not.
 *
 * A wall ending where it starts is edited as the closed ring it draws as.
 *
 * @param wall The wall to edit; never mutated.
 * @param segmentIndex Segment i joins vertices i and i+1, wrapping when closed.
 * @param text The length as typed, e.g. `12'6` or `9'0 1/8`.
 * @param precisionIn Display precision for the lengths quoted in a refusal.
 *
 * @returns The edited wall — `wall` itself when the segment already has that
 *   length — or the refusal to show.
 */
export function editSegmentLength(
  wall: Wall,
  segmentIndex: number,
  text: string,
  precisionIn: number,
): SegmentLengthEdit {
  const targetIn = parseFeetInches(text)
  if (targetIn === null || targetIn <= 0) {
    return refuse({
      severity: 'error',
      message: "Enter a length like 12'6 or 9'0 1/8.",
      blockingSegments: [],
    })
  }
  if (wall.locked_segments.includes(segmentIndex)) return refuse(lockedSegmentRefusal(segmentIndex))
  const ring = unfoldRing(wall)
  const result = setSegmentLength(
    { vertices: ring.vertices, closed: ring.closed, lockedSegments: ring.locked_segments },
    segmentIndex,
    targetIn,
  )
  if (result.status === 'ok') {
    const vertices = refoldVertices(wall, result.vertices)
    const unchanged = vertices.every(
      (vertex, index) => vertex.x === wall.vertices[index].x && vertex.y === wall.vertices[index].y,
    )
    return { ok: true, wall: unchanged ? wall : { ...wall, vertices } }
  }
  const blockingSegments = result.blockingSegments
  if (result.status === 'misclosure') {
    return refuse({
      severity: 'info',
      message: `Loop closes with ${formatFeetInches(result.misclosureIn, precisionIn)} left over on this wall — geometry left unchanged.`,
      blockingSegments,
    })
  }
  const list = blockingSegments.map((segment) => segment + 1).join(', ')
  return refuse({
    severity: 'error',
    message:
      blockingSegments.length > 0
        ? `Blocked by locked segment${blockingSegments.length > 1 ? 's' : ''} ${list}.`
        : 'This edit cannot be applied.',
    blockingSegments,
  })
}

function refuse(refusal: SegmentEditRefusal): SegmentLengthEdit {
  return { ok: false, refusal }
}

/** Locks or frees one segment; returns `wall` itself when it already is as asked. */
export function setSegmentLock(wall: Wall, segmentIndex: number, locked: boolean): Wall {
  if (wall.locked_segments.includes(segmentIndex) === locked) return wall
  const next = locked
    ? [...wall.locked_segments, segmentIndex].sort((a, b) => a - b)
    : wall.locked_segments.filter((segment) => segment !== segmentIndex)
  return { ...wall, locked_segments: next }
}

/** Locks or frees every segment of the chain; returns `wall` itself when all already are as asked. */
export function setAllSegmentLocks(wall: Wall, locked: boolean): Wall {
  if (locked ? areAllSegmentsLocked(wall) : wall.locked_segments.length === 0) return wall
  return { ...wall, locked_segments: locked ? segmentIndices(wall) : [] }
}

export function areAllSegmentsLocked(wall: Wall): boolean {
  const indices = segmentIndices(wall)
  return indices.length > 0 && indices.every((index) => wall.locked_segments.includes(index))
}

function segmentIndices(wall: Wall): number[] {
  return Array.from(
    { length: segmentCountOf(wall.vertices.length, wall.closed) },
    (_, index) => index,
  )
}
