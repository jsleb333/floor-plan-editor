import type { CornerJoint, FlushJoint, Joint, Point, TeeJoint, Wall, WallEnd } from '@/types/plan'

import { projectPointOnSegment } from '../lines'
import { wallSegmentSpan } from '../openings'
import { EPSILON, cross, distance, normalize, sub } from '../vec'
import { wallFaceOffsets } from '../wallOutline'
import { COINCIDENCE_TOLERANCE_IN } from './coincidence'
import { surfaceLine, vertexAt } from './constraintSolver'
import { cornerJointId } from './jointIdentity'

/** How far off parallel two surfaces may be (sine) and still count as one line. */
const PARALLEL_TOLERANCE = 1e-6

/**
 * What the stored geometry still bears out of a relation: the relation itself
 * while its walls touch as it says, nothing once they have come apart.
 *
 * Looser than `violations`: it accepts what the coincidence pass would derive
 * (`deriveJoints`), such as an end lying inside its host's body, which the
 * constraint step has yet to bring to the surface. A corner of several walls
 * leaves a smaller corner for each group still meeting.
 *
 * A relation whose parties cannot be located (a missing wall or segment) is
 * returned whole: nothing says it is broken.
 */
export function standingParts(joint: Joint, walls: ReadonlyMap<string, Wall>): readonly Joint[] {
  switch (joint.kind) {
    case 'corner':
      return cornerParts(joint, walls)
    case 'tee':
      return isOnHostLine(joint, walls) ? [joint] : []
    case 'flush':
      return isOneSurface(joint, walls) ? [joint] : []
  }
}

/**
 * How far past the ends of its recorded host segment a T's end lies, in inches
 * along the segment; 0 beside it, `null` when either cannot be located.
 */
export function teeOverhangIn(joint: TeeJoint, walls: ReadonlyMap<string, Wall>): number | null {
  const host = walls.get(joint.host.wall_id)
  const span = host && wallSegmentSpan(host, joint.host.segment_index)
  const point = endPoint(walls, joint.end.wall_id, joint.end.end)
  if (!span || !point) return null
  const along = projectPointOnSegment(point, span.a, span.b).tRaw * span.lengthIn
  return Math.max(-along, along - span.lengthIn, 0)
}

function cornerParts(joint: CornerJoint, walls: ReadonlyMap<string, Wall>): readonly Joint[] {
  const groups: { ref: CornerJoint['ends'][number]; point: Point }[][] = []
  for (const ref of joint.ends) {
    const point = endPoint(walls, ref.wall_id, ref.end)
    if (!point) return [joint]
    const group = groups.find((candidate) =>
      candidate.some((member) => distance(member.point, point) <= COINCIDENCE_TOLERANCE_IN),
    )
    if (group) group.push({ ref, point })
    else groups.push([{ ref, point }])
  }
  if (groups.length <= 1) return [joint]
  return groups
    .filter((group) => group.length > 1)
    .map((group) => {
      const ends = group.map((member) => member.ref)
      return { ...joint, id: cornerJointId(ends), ends }
    })
}

/** Whether a T's end is within its host's thickness, measured across the recorded segment. */
function isOnHostLine(joint: TeeJoint, walls: ReadonlyMap<string, Wall>): boolean {
  const host = walls.get(joint.host.wall_id)
  const span = host && wallSegmentSpan(host, joint.host.segment_index)
  const point = endPoint(walls, joint.end.wall_id, joint.end.end)
  if (!host || !span || !point || span.lengthIn <= EPSILON) return true
  const [left, right] = wallFaceOffsets(host.reference, host.thickness_in)
  // Negative cross is the left of travel (see `vec.ts`); offsets are positive there.
  const across = -cross(normalize(sub(span.b, span.a)), sub(point, span.a))
  return across <= left + COINCIDENCE_TOLERANCE_IN && across >= right - COINCIDENCE_TOLERANCE_IN
}

/** Whether two declared surfaces still lie on one line, however far apart along it. */
function isOneSurface(joint: FlushJoint, walls: ReadonlyMap<string, Wall>): boolean {
  const wallA = walls.get(joint.a.ref.wall_id)
  const wallB = walls.get(joint.b.ref.wall_id)
  const a = wallA && surfaceLine(wallA, joint.a)
  const b = wallB && surfaceLine(wallB, joint.b)
  if (!a || !b) return true
  return (
    Math.abs(cross(a.direction, b.direction)) <= PARALLEL_TOLERANCE &&
    Math.abs(cross(a.direction, sub(b.point, a.point))) <= COINCIDENCE_TOLERANCE_IN
  )
}

function endPoint(walls: ReadonlyMap<string, Wall>, wallId: string, end: WallEnd): Point | null {
  const wall = walls.get(wallId)
  return wall && wall.vertices.length > 0 ? vertexAt(wall, end) : null
}
