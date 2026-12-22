import { DEVICE_CATALOG, effectiveDeviceFootprint } from '@/devices/catalog'
import type { EditorCommand, WallSplitPoint } from '@/engine/commands'
import { straightenWall } from '@/engine/wallStraightening'
import type { StraightenedWall } from '@/engine/wallStraightening'
import type {
  BevelEnd,
  CornerJoint,
  Device,
  Dimension,
  DimensionAnchor,
  FlushParty,
  Guide,
  Joint,
  Opening,
  PlanDocument,
  Point,
  Wall,
  WallBodyRef,
  WallEnd,
  WallEndRef,
  WallSide,
} from '@/types/plan'
import {
  COINCIDENCE_TOLERANCE_IN,
  EPSILON,
  add,
  clampOpeningT,
  clampSegmentT,
  cornerJointId,
  cross,
  deriveJoints,
  distance,
  dot,
  endKey,
  flushJointId,
  isEndRef,
  isFoldedRing,
  lineIntersection,
  normalize,
  perpendicular,
  projectPointOnSegment,
  resolveDimensionAnchor,
  resolveGuideLine,
  resolveWallNetwork,
  scale,
  sub,
  teeJointId,
  wallEndAt,
  wallFaceOffsets,
  wallIdsOf,
  wallSegmentSpan,
} from '@/utils/geometry'
import type { ResolvedNetwork, WallReference } from '@/utils/geometry'

/** A cut closer than this to a segment end, in inches, is a cut at that end's vertex. */
const VERTEX_SNAP_IN = 1e-6

/** How far an attachment may reach past the cut, in inches, and still not count as cut through. */
const STRADDLE_TOLERANCE_IN = 1e-6

/** Two positions along a wall closer than this, in inches, are drawn at the same place. */
const DRAWN_TOLERANCE_IN = 1e-6

/** Thicknesses closer than this, in inches, are the same thickness. */
const THICKNESS_TOLERANCE_IN = 1e-9

/**
 * Mitres farther than this many face offsets from their vertex fall back to a
 * bevel — the limit `offsetPolyline` and the corner resolver both apply.
 */
const MITRE_LIMIT_FACTOR = 4

/**
 * The outcome of planning a split or a join: the primitive commands that carry
 * it out, or why it is refused. A refusal is a normal answer, not an error —
 * the editor shows it before the user commits (spec E6).
 */
export type WallEditPlan = { ok: true; commands: EditorCommand[] } | { ok: false; reason: string }

type SplitWallCommand = Extract<EditorCommand, { type: 'splitWall' }>
type JoinWallsCommand = Extract<EditorCommand, { type: 'joinWalls' }>
type DeviceAttachment = NonNullable<Device['attachment']>

/** A segment of the walls an edit produces, and an attachment's position along it. */
interface Placement {
  wallId: string
  segmentIndex: number
  t: number
}

/** Rewrites references to the walls an edit replaces; every other wall's refs pass through. */
interface RefMapper {
  end(ref: WallEndRef): WallEndRef
  /** `along` is where on the body the relation sits, when that decides the new segment. */
  body(ref: WallBodyRef, along: Point | null): WallBodyRef
  /** Whether the wall was reversed, so its left and right surfaces swap names. */
  flips(wallId: string): boolean
}

/** Where a split cuts, once a point along a segment is resolved. */
interface SplitLocation {
  /** Index of the split vertex in the vertex list after any insertion. */
  vertex: number
  /** The segment cut in two, and where, when the split falls inside one. */
  cut: { segment: number; t: number; point: Point } | null
}

/**
 * Plans breaking a wall in two (spec S3), without moving anything that is drawn.
 *
 * An open wall becomes two walls meeting at the split point, held together by
 * the mitred corner a coincidence pass would derive there; both keep the
 * thickness, reference side, colour and the locks of the segments they hold (a
 * locked segment cut in two leaves both halves locked). A closed wall becomes
 * ONE open wall that starts and ends at the split point: it still draws as a
 * ring, since its ends coincide, and a second split leaves two walls. Openings and devices move to the piece and segment that contain them
 * (spec §4.2), one drawn clamped staying clamped there, relations, guides and dimension anchors naming the wall to the
 * piece that holds their end, vertex or segment (a face corner at the split
 * vertex becomes the end corner of the first piece), and wires follow their devices
 * on their own.
 *
 * Refused when the cut would change the drawing: through an opening (a pocket
 * door's cavity included) or a baseboard-style footprint, at a corner sharp
 * enough to bevel, or where another wall ends (it would join the new corner).
 */
export function planSplitWall(document: PlanDocument, command: SplitWallCommand): WallEditPlan {
  const wallIndex = document.walls.findIndex((wall) => wall.id === command.wallId)
  if (wallIndex === -1) return refuse('There is no such wall.')
  const wall = document.walls[wallIndex]
  const location = locateSplit(wall, command.at)
  if (typeof location === 'string') return refuse(location)

  const vertices = location.cut
    ? [
        ...wall.vertices.slice(0, location.cut.segment + 1),
        location.cut.point,
        ...wall.vertices.slice(location.cut.segment + 1),
      ]
    : [...wall.vertices]
  const count = vertices.length
  const k = location.vertex
  if (!wall.closed) {
    if (k <= 0 || k >= count - 1) return refuse('A wall cannot be split at one of its ends.')
    if (document.walls.some((other) => other.id === command.newWallId)) {
      return refuse(`The id ${command.newWallId} is already used by another wall.`)
    }
  }

  const cutThrough = straddledAttachment(document, wall, location)
  if (cutThrough) return refuse(`The cut goes through ${cutThrough}.`)

  const folded = isFoldedRing(wall)
  if (!wall.closed) {
    const meetingPoints = folded ? [vertices[k], vertices[0]] : [vertices[k]]
    if (meetingPoints.some((point) => anotherWallEndsAt(document, wall.id, point))) {
      return refuse('Another wall ends here; splitting would change how they meet.')
    }
    const sharp =
      bevelsAt(wall, vertices[k - 1], vertices[k], vertices[k + 1]) ||
      (folded && bevelsAt(wall, vertices[count - 2], vertices[0], vertices[1]))
    if (sharp) return refuse('This corner is too sharp to mitre; splitting it would leave a seam.')
  }

  const newWallId = wall.closed ? wall.id : command.newWallId
  /** The piece and segment a segment of the cut vertex list ends up on. */
  const pieceOf = (segment: number): { wallId: string; segmentIndex: number } => {
    if (wall.closed) return { wallId: wall.id, segmentIndex: (segment - k + count) % count }
    return segment < k
      ? { wallId: wall.id, segmentIndex: segment }
      : { wallId: newWallId, segmentIndex: segment - k }
  }
  /**
   * The place on the pieces of what is stored at `storedT` and drawn at `drawnT`.
   * The piece that draws it holds it, and a clamped position stays as far past
   * the end it is clamped at (spec §4.2).
   */
  const place = (segment: number, drawnT: number, storedT = drawnT): Placement => {
    const moved = throughCut(location, segment, drawnT)
    return { ...pieceOf(moved.segment), t: moved.t + (storedT - drawnT) }
  }
  const locksOf = (wallId: string): number[] =>
    sortedUnique(
      wall.locked_segments
        .flatMap((segment) => {
          if (!location.cut || segment < location.cut.segment) return [segment]
          return segment === location.cut.segment ? [segment, segment + 1] : [segment + 1]
        })
        .map(pieceOf)
        .filter((piece) => piece.wallId === wallId)
        .map((piece) => piece.segmentIndex),
    )

  const mapper: RefMapper = {
    end: (ref) =>
      !wall.closed && ref.wall_id === wall.id && ref.end === 'end'
        ? { wall_id: newWallId, end: 'end' }
        : ref,
    body: (ref, along) => {
      if (ref.wall_id !== wall.id) return ref
      const placement = place(
        ref.segment_index,
        along ? distanceAlong(wall, ref.segment_index, along) : 0,
      )
      return { wall_id: placement.wallId, segment_index: placement.segmentIndex }
    },
    flips: () => false,
  }

  const firstPiece: Wall = {
    ...wall,
    closed: false,
    vertices: wall.closed
      ? [...vertices.slice(k), ...vertices.slice(0, k), vertices[k]]
      : vertices.slice(0, k + 1),
    locked_segments: locksOf(wall.id),
  }
  const secondPiece: Wall = {
    ...wall,
    id: newWallId,
    vertices: vertices.slice(k),
    locked_segments: locksOf(newWallId),
  }
  const commands: EditorCommand[] = [{ type: 'updateWall', wallId: wall.id, wall: firstPiece }]
  const added: Joint[] = []
  if (!wall.closed) {
    commands.push({ type: 'addWall', wall: secondPiece, index: wallIndex + 1 })
    added.push(corner({ wall_id: wall.id, end: 'end' }, { wall_id: newWallId, end: 'start' }))
    if (folded) {
      added.push(corner({ wall_id: newWallId, end: 'end' }, { wall_id: wall.id, end: 'start' }))
    }
  }
  const joints = jointCommands(document, new Set([wall.id]), new Set(), mapper, added)
  commands.push(...joints.removals, ...joints.additions)

  for (const opening of document.openings) {
    if (opening.wall_id !== wall.id) continue
    const onCut = location.cut?.segment === opening.segment_index
    const drawnT = onCut ? openingCentre(wall, opening) : opening.t
    const placement = place(opening.segment_index, drawnT, opening.t)
    const next: Opening = {
      ...opening,
      wall_id: placement.wallId,
      segment_index: placement.segmentIndex,
      t: placement.t,
    }
    if (!sameJson(next, opening)) {
      commands.push({ type: 'updateOpening', openingId: opening.id, opening: next })
    }
  }
  for (const device of document.devices) {
    const attachment = device.attachment
    if (attachment?.wall_id !== wall.id) continue
    const onCut = location.cut?.segment === attachment.segment_index
    const drawnT = onCut ? deviceAnchorT(wall, device) : attachment.t
    const placement = place(attachment.segment_index, drawnT, attachment.t)
    const next: Device = {
      ...device,
      attachment: {
        ...attachment,
        wall_id: placement.wallId,
        segment_index: placement.segmentIndex,
        t: placement.t,
      },
    }
    if (!sameJson(next, device))
      commands.push({ type: 'updateDevice', deviceId: device.id, device: next })
  }
  commands.push(...guideCommands(document, mapper, new Set()))
  /** The piece holding a vertex of the wall, and its index there; the split vertex stays on the first. */
  const placeVertex = (vertex: number): { piece: Wall; index: number } => {
    const v = vertex + (location.cut !== null && vertex > location.cut.segment ? 1 : 0)
    if (wall.closed) return { piece: firstPiece, index: (v - k + count) % count }
    return v <= k ? { piece: firstPiece, index: v } : { piece: secondPiece, index: v - k }
  }
  commands.push(
    ...dimensionCommands(document, (anchor) => {
      if (anchor.wall_id !== wall.id) return anchor
      switch (anchor.kind) {
        case 'vertex': {
          if (anchor.vertex_index >= wall.vertices.length) return null
          const { piece, index } = placeVertex(anchor.vertex_index)
          return { ...anchor, wall_id: piece.id, vertex_index: index }
        }
        case 'face_corner': {
          if (anchor.vertex_index >= wall.vertices.length) return null
          const { piece, index } = placeVertex(anchor.vertex_index)
          const end = wallEndAt(piece, index)
          return end
            ? { kind: 'face_end', wall_id: piece.id, end, side: anchor.side }
            : { ...anchor, wall_id: piece.id, vertex_index: index }
        }
        case 'face_end': {
          const ref = mapper.end({ wall_id: anchor.wall_id, end: anchor.end })
          return { ...anchor, wall_id: ref.wall_id, end: ref.end }
        }
        case 'segment': {
          const span = wallSegmentSpan(wall, anchor.segment_index)
          if (!span) return null
          const onCut = location.cut?.segment === anchor.segment_index
          const drawnT = onCut ? clampSegmentT(anchor.t, span.lengthIn) : anchor.t
          const placement = place(anchor.segment_index, drawnT, anchor.t)
          return {
            ...anchor,
            wall_id: placement.wallId,
            segment_index: placement.segmentIndex,
            t: placement.t,
          }
        }
      }
    }),
  )
  return { ok: true, commands }
}

/**
 * Plans merging two walls that meet end to end into one (spec S3), without
 * moving anything that is drawn. The first wall (`wallId`) survives with its
 * id, colour and other properties; the second's vertices, locks, openings,
 * devices, relations, guides and dimension anchors move onto it; a dimension
 * end on a face corner where the two met stays on it, now a bend of one wall. A second wall drawn the other way
 * is reversed first, which flips what is measured along it (`t` from the other
 * end, left and right swapped, door hinge and swing mirrored). When the far ends
 * meet as well the result is a closed wall. Where the two walls
 * run straight on, the shared vertex goes and its two segments become one, so
 * joining undoes a split; see {@link dropMeetingVertices} for when it stays.
 *
 * Refused unless the walls are open, meet in a mitred corner of their own (no
 * third wall at it, nothing else holding those ends), and agree on thickness
 * and reference side.
 */
export function planJoinWalls(document: PlanDocument, command: JoinWallsCommand): WallEditPlan {
  const first = document.walls.find((wall) => wall.id === command.wallId)
  const second = document.walls.find((wall) => wall.id === command.otherWallId)
  if (!first || !second) return refuse('There is no such wall.')
  if (first.id === second.id) return refuse('Pick two different walls to join.')
  if (isRingLike(first) || isRingLike(second)) {
    return refuse('A closed wall has no free end to join.')
  }

  const meetings = document.joints.filter(
    (joint): joint is CornerJoint =>
      joint.kind === 'corner' &&
      joint.ends.some((ref) => ref.wall_id === first.id) &&
      joint.ends.some((ref) => ref.wall_id === second.id),
  )
  if (meetings.length === 0) return refuse("These walls don't meet end to end.")
  if (meetings.some((joint) => joint.ends.length !== 2)) {
    return refuse('Another wall meets them at that corner; joining would change it.')
  }
  if (meetings.some((joint) => joint.rule === 'square')) {
    return refuse('Their corner is square-capped, which a single wall cannot draw.')
  }
  const pairs = meetings.map((joint) => ({
    joint,
    first: endOf(joint, first.id),
    second: endOf(joint, second.id),
  }))
  if (
    pairs.length > 2 ||
    (pairs.length === 2 &&
      (pairs[0].first === pairs[1].first || pairs[0].second === pairs[1].second))
  ) {
    return refuse('These walls meet in more than one corner at the same end.')
  }
  const primary = pairs.find((pair) => pair.first === 'end') ?? pairs[0]
  const loop = pairs.length === 2
  const reversed = primary.first === primary.second
  const firstLeads = primary.first === 'end'

  if (Math.abs(first.thickness_in - second.thickness_in) > THICKNESS_TOLERANCE_IN) {
    return refuse('The walls have different thicknesses.')
  }
  const secondReference = reversed ? mirrored(second.reference) : second.reference
  if (secondReference !== first.reference) {
    return refuse('Their reference lines sit on different sides of the walls.')
  }

  const consumedJointIds = new Set(meetings.map((joint) => joint.id))
  const consumedEnds = new Set(
    pairs.flatMap((pair) => [endKey(first.id, pair.first), endKey(second.id, pair.second)]),
  )
  for (const joint of document.joints) {
    if (consumedJointIds.has(joint.id)) continue
    const ids = wallIdsOf(joint)
    if (ids.includes(first.id) && ids.includes(second.id)) {
      return refuse('The walls are also related elsewhere; joining would relate a wall to itself.')
    }
    if (endRefsOf(joint).some((ref) => consumedEnds.has(endKey(ref.wall_id, ref.end)))) {
      return refuse('Another relation holds the ends that meet; joining would break it.')
    }
  }

  const firstSegments = first.vertices.length - 1
  const secondSegments = second.vertices.length - 1
  const secondVertices = reversed ? [...second.vertices].reverse() : second.vertices
  const chain = firstLeads
    ? [...first.vertices, ...secondVertices.slice(1)]
    : [...secondVertices, ...first.vertices.slice(1)]
  const firstOffset = firstLeads ? 0 : secondSegments
  const secondOffset = firstLeads ? firstSegments : 0
  const segmentOf = (wallId: string, segment: number): number =>
    wallId === first.id
      ? segment + firstOffset
      : (reversed ? secondSegments - 1 - segment : segment) + secondOffset
  const tOf = (wallId: string, segment: number, t: number): number =>
    wallId === second.id && reversed ? segmentLength(second, segment) - t : t
  const flips = (wallId: string): boolean => reversed && wallId === second.id
  const firstFar = oppositeEnd(primary.first)
  const secondFar = oppositeEnd(primary.second)

  /** The chain with every vertex kept, and what sits on the two walls addressed along it. */
  const joined: Wall = {
    ...first,
    vertices: loop ? chain.slice(0, -1) : chain,
    closed: loop,
    locked_segments: sortedUnique([
      ...first.locked_segments.map((segment) => segmentOf(first.id, segment)),
      ...second.locked_segments.map((segment) => segmentOf(second.id, segment)),
    ]),
  }
  const joinedVertex = (wallId: string, vertex: number): number => {
    const index =
      wallId === first.id
        ? vertex + firstOffset
        : (reversed ? secondSegments - vertex : vertex) + secondOffset
    return loop && index === chain.length - 1 ? 0 : index
  }
  const isJoined = (wallId: string): boolean => wallId === first.id || wallId === second.id
  const joinedOpening = (opening: Opening): Opening => {
    const flipped = flips(opening.wall_id)
    return {
      ...opening,
      wall_id: first.id,
      segment_index: segmentOf(opening.wall_id, opening.segment_index),
      t: tOf(opening.wall_id, opening.segment_index, opening.t),
      hinge: flipped ? oppositeSide(opening.hinge) : opening.hinge,
      swing: flipped ? (opening.swing === 'in' ? 'out' : 'in') : opening.swing,
    }
  }
  const joinedAttachment = (attachment: DeviceAttachment): DeviceAttachment => ({
    wall_id: first.id,
    segment_index: segmentOf(attachment.wall_id, attachment.segment_index),
    t: tOf(attachment.wall_id, attachment.segment_index, attachment.t),
    side: flips(attachment.wall_id) ? oppositeSide(attachment.side) : attachment.side,
  })
  /** The bend of the joined wall that the corner at an end where the walls met becomes. */
  const meetingCorner = (wallId: string, end: WallEnd, side: WallSide): DimensionAnchor => {
    const lastVertex = (wallId === first.id ? first : second).vertices.length - 1
    const arrives = (end === 'end') !== flips(wallId)
    return {
      kind: 'face_corner',
      wall_id: first.id,
      vertex_index: joinedVertex(wallId, end === 'start' ? 0 : lastVertex),
      side: flips(wallId) ? oppositeSide(side) : side,
      bevel_end: arrives ? 'arriving' : 'departing',
    }
  }
  /** `null` for an anchor naming nothing. */
  const joinedAnchor = (anchor: DimensionAnchor): DimensionAnchor | null => {
    const source = anchor.wall_id === first.id ? first : second
    const flipped = flips(anchor.wall_id)
    switch (anchor.kind) {
      case 'vertex':
        if (anchor.vertex_index >= source.vertices.length) return null
        return {
          kind: 'vertex',
          wall_id: first.id,
          vertex_index: joinedVertex(anchor.wall_id, anchor.vertex_index),
        }
      case 'face_end': {
        if (consumedEnds.has(endKey(anchor.wall_id, anchor.end))) {
          return meetingCorner(anchor.wall_id, anchor.end, anchor.side)
        }
        const ref = farEnd({ wall_id: anchor.wall_id, end: anchor.end })
        return {
          ...anchor,
          wall_id: ref.wall_id,
          end: ref.end,
          side: flipped ? oppositeSide(anchor.side) : anchor.side,
        }
      }
      case 'face_corner': {
        if (anchor.vertex_index >= source.vertices.length) return null
        const { wall_id, side } = anchor
        const end = wallEndAt(source, anchor.vertex_index)
        if (end) return joinedAnchor({ kind: 'face_end', wall_id, end, side })
        return {
          kind: 'face_corner',
          wall_id: first.id,
          vertex_index: joinedVertex(wall_id, anchor.vertex_index),
          side: flipped ? oppositeSide(side) : side,
          bevel_end: flipped ? oppositeBevelEnd(anchor.bevel_end) : anchor.bevel_end,
        }
      }
      case 'segment': {
        if (!wallSegmentSpan(source, anchor.segment_index)) return null
        return {
          ...anchor,
          wall_id: first.id,
          segment_index: segmentOf(anchor.wall_id, anchor.segment_index),
          t: tOf(anchor.wall_id, anchor.segment_index, anchor.t),
          side: flipped && anchor.side ? oppositeSide(anchor.side) : anchor.side,
        }
      }
    }
  }
  const farEnd = (ref: WallEndRef): WallEndRef => {
    if (ref.wall_id === first.id && ref.end === firstFar) {
      return { wall_id: first.id, end: firstLeads ? 'start' : 'end' }
    }
    if (ref.wall_id === second.id && ref.end === secondFar) {
      return { wall_id: first.id, end: firstLeads ? 'end' : 'start' }
    }
    return ref
  }

  const meetingVertex = firstLeads ? firstSegments : secondSegments
  const merged = dropMeetingVertices(
    document,
    joined,
    second.id,
    loop ? [meetingVertex, 0] : [meetingVertex],
    {
      openings: document.openings
        .filter((opening) => isJoined(opening.wall_id))
        .map((opening) => joinedOpening(opening)),
      devices: document.devices.flatMap((device) =>
        device.attachment && isJoined(device.attachment.wall_id)
          ? [{ ...device, attachment: joinedAttachment(device.attachment) }]
          : [],
      ),
      anchors: document.dimensions
        .flatMap((dimension) => [dimension.anchor1, dimension.anchor2])
        .filter((anchor) => anchor !== null)
        .filter((anchor) => isJoined(anchor.wall_id))
        .map((anchor) => joinedAnchor(anchor))
        .filter((anchor) => anchor !== null),
    },
  )

  const mapper: RefMapper = {
    end: farEnd,
    body: (ref) =>
      isJoined(ref.wall_id)
        ? {
            wall_id: first.id,
            segment_index: merged.place(segmentOf(ref.wall_id, ref.segment_index), 0).segment,
          }
        : ref,
    flips,
  }

  const joints = jointCommands(
    document,
    new Set([first.id, second.id]),
    consumedJointIds,
    mapper,
    [],
  )
  const commands: EditorCommand[] = [...joints.removals]
  for (const opening of document.openings) {
    if (!isJoined(opening.wall_id)) continue
    const next = settled(merged, joinedOpening(opening))
    if (!sameJson(next, opening)) {
      commands.push({ type: 'updateOpening', openingId: opening.id, opening: next })
    }
  }
  for (const device of document.devices) {
    if (!device.attachment || !isJoined(device.attachment.wall_id)) continue
    const next: Device = {
      ...device,
      attachment: settled(merged, joinedAttachment(device.attachment)),
    }
    if (!sameJson(next, device))
      commands.push({ type: 'updateDevice', deviceId: device.id, device: next })
  }
  commands.push(...guideCommands(document, mapper, consumedEnds))
  commands.push(
    ...dimensionCommands(document, (anchor) => {
      if (!isJoined(anchor.wall_id)) return anchor
      const next = joinedAnchor(anchor)
      return next && settledAnchor(merged, next)
    }),
  )
  commands.push(
    { type: 'updateWall', wallId: first.id, wall: merged.wall },
    { type: 'removeWall', wallId: second.id },
    ...joints.additions,
  )
  return { ok: true, commands }
}

/** What sits on a joined wall, addressed along it with every vertex kept. */
interface JoinedAttachments {
  openings: readonly Opening[]
  devices: readonly Device[]
  anchors: readonly DimensionAnchor[]
}

/**
 * The joined wall without the vertices where the two walls met, wherever they
 * ran straight on and nothing depends on the vertex. One stays when
 *
 * - the walls turn or double back there, or one of its two segments is locked
 *   and the other is not (one segment cannot be half locked);
 * - a dimension end is anchored to the vertex itself;
 * - something is held in place by the segment ending there, and would be drawn
 *   elsewhere on a longer one: an attachment clamped onto it (spec §4.2), an
 *   opening wider than it, a baseboard or a pocket door's cavity cut short;
 * - a wall end abuts right at the vertex, attached to neither segment, and the
 *   relation pass would attach it to the longer one.
 *
 * @param joined The joined wall with every vertex kept; it has the first wall's id.
 * @param secondId The wall the join removes.
 * @param meetings The vertices of `joined` where the two walls met.
 */
function dropMeetingVertices(
  document: PlanDocument,
  joined: Wall,
  secondId: string,
  meetings: readonly number[],
  attachments: JoinedAttachments,
): StraightenedWall {
  const others = document.walls.filter((wall) => wall.id !== joined.id && wall.id !== secondId)
  const newTee = (candidate: StraightenedWall): boolean => {
    const known = new Set([
      ...teesOnto(document.joints, [joined.id, secondId]),
      ...teesOnto(deriveJoints([...others, joined]), [joined.id]),
    ])
    return teesOnto(deriveJoints([...others, candidate.wall]), [joined.id]).some(
      (end) => !known.has(end),
    )
  }

  let result = identityStraightening(joined)
  for (const vertex of meetings) {
    const candidate = straightenWall(joined, new Set([...result.dropped, vertex]))
    if (candidate && drawsSame(joined, candidate, attachments) && !newTee(candidate)) {
      result = candidate
    }
  }
  return result
}

function identityStraightening(wall: Wall): StraightenedWall {
  return {
    wall,
    dropped: new Set(),
    place: (segment, t) => ({ segment, t }),
    vertexIndex: (vertex) => vertex,
  }
}

/** The wall ends the given joints attach to the body of one of `hostIds`. */
function teesOnto(joints: readonly Joint[], hostIds: readonly string[]): string[] {
  return joints.flatMap((joint) =>
    joint.kind === 'tee' && hostIds.includes(joint.host.wall_id)
      ? [endKey(joint.end.wall_id, joint.end.end)]
      : [],
  )
}

/** Whether everything on `wall` draws at the same place once it is straightened. */
function drawsSame(
  wall: Wall,
  straightened: StraightenedWall,
  { openings, devices, anchors }: JoinedAttachments,
): boolean {
  const sameSpan = (
    segment: number,
    before: { lo: number; hi: number },
    after: { lo: number; hi: number },
  ): boolean => {
    const offset = straightened.place(segment, 0).t
    return (
      Math.abs(before.lo + offset - after.lo) <= DRAWN_TOLERANCE_IN &&
      Math.abs(before.hi + offset - after.hi) <= DRAWN_TOLERANCE_IN
    )
  }
  return (
    openings.every((opening) =>
      sameSpan(
        opening.segment_index,
        openingSpan(wall, opening),
        openingSpan(straightened.wall, settled(straightened, opening)),
      ),
    ) &&
    devices.every(
      (device) =>
        !device.attachment ||
        sameSpan(
          device.attachment.segment_index,
          deviceSpan(wall, device),
          deviceSpan(straightened.wall, {
            ...device,
            attachment: settled(straightened, device.attachment),
          }),
        ),
    ) &&
    anchors.every((anchor) => {
      if (anchor.kind === 'vertex') return !straightened.dropped.has(anchor.vertex_index)
      if (anchor.kind === 'face_end' || anchor.kind === 'face_corner') return true
      return sameSpan(
        anchor.segment_index,
        anchorSpan(wall, anchor),
        anchorSpan(straightened.wall, settled(straightened, anchor)),
      )
    })
  )
}

/** An address along a joined wall, moved onto the straightened one. */
function settled<T extends { segment_index: number; t: number }>(
  straightened: StraightenedWall,
  address: T,
): T {
  const { segment, t } = straightened.place(address.segment_index, address.t)
  return { ...address, segment_index: segment, t }
}

/**
 * A dimension anchor on a joined wall, moved onto the straightened one. A corner
 * at a dropped vertex becomes the point of its face beside where the vertex was.
 */
function settledAnchor(straightened: StraightenedWall, anchor: DimensionAnchor): DimensionAnchor {
  switch (anchor.kind) {
    case 'vertex':
      return { ...anchor, vertex_index: straightened.vertexIndex(anchor.vertex_index) }
    case 'face_end':
      return anchor
    case 'face_corner': {
      const { wall_id, vertex_index, side } = anchor
      if (!straightened.dropped.has(vertex_index)) {
        return { ...anchor, vertex_index: straightened.vertexIndex(vertex_index) }
      }
      const { segment, t } = straightened.place(vertex_index, 0)
      return { kind: 'segment', wall_id, segment_index: segment, t, side }
    }
    case 'segment':
      return settled(straightened, anchor)
  }
}

function refuse(reason: string): WallEditPlan {
  return { ok: false, reason }
}

/** Resolves a split point to a vertex of the (possibly augmented) vertex list, or a refusal. */
function locateSplit(wall: Wall, at: WallSplitPoint): SplitLocation | string {
  const count = wall.vertices.length
  if ('vertex_index' in at) {
    if (!Number.isInteger(at.vertex_index) || at.vertex_index < 0 || at.vertex_index >= count) {
      return 'The wall has no such vertex.'
    }
    return { vertex: at.vertex_index, cut: null }
  }
  const span = wallSegmentSpan(wall, at.segment_index)
  if (!span || !Number.isFinite(at.t)) return 'The wall has no such segment.'
  if (at.t <= VERTEX_SNAP_IN) return { vertex: at.segment_index, cut: null }
  if (at.t >= span.lengthIn - VERTEX_SNAP_IN) {
    return { vertex: (at.segment_index + 1) % count, cut: null }
  }
  const point = add(span.a, scale(normalize(sub(span.b, span.a)), at.t))
  return {
    vertex: at.segment_index + 1,
    cut: { segment: at.segment_index, t: at.t, point },
  }
}

/** Where position `t` on original segment `segment` lies once the cut vertex is inserted. */
function throughCut(
  location: SplitLocation,
  segment: number,
  t: number,
): { segment: number; t: number } {
  const cut = location.cut
  if (!cut || segment < cut.segment) return { segment, t }
  if (segment > cut.segment) return { segment: segment + 1, t }
  return t <= cut.t ? { segment, t } : { segment: segment + 1, t: t - cut.t }
}

/** The first opening or footprint device the cut would go through, as a phrase, if any. */
function straddledAttachment(
  document: PlanDocument,
  wall: Wall,
  location: SplitLocation,
): string | null {
  const cut = location.cut
  if (!cut) return null
  const crosses = (span: { lo: number; hi: number }): boolean =>
    span.lo + STRADDLE_TOLERANCE_IN < cut.t && cut.t < span.hi - STRADDLE_TOLERANCE_IN
  for (const opening of document.openings) {
    if (opening.wall_id !== wall.id || opening.segment_index !== cut.segment) continue
    if (crosses(openingSpan(wall, opening))) return `a ${opening.kind}`
  }
  for (const device of document.devices) {
    const attachment = device.attachment
    if (attachment?.wall_id !== wall.id || attachment.segment_index !== cut.segment) continue
    if (crosses(deviceSpan(wall, device))) {
      return `a ${DEVICE_CATALOG[device.type].label.toLowerCase()}`
    }
  }
  return null
}

/**
 * The stretch of its segment an opening draws on, as `openingJambs` and the
 * pocket-door cavity measure it: cut there and the clamp or the cavity changes.
 */
function openingSpan(wall: Wall, opening: Opening): { lo: number; hi: number } {
  const lengthIn = segmentLength(wall, opening.segment_index)
  const centre = clampOpeningT(opening.t, opening.width_in, lengthIn)
  const half = Math.min(opening.width_in, lengthIn) / 2
  let lo = centre - half
  let hi = centre + half
  if (opening.kind === 'door' && opening.style === 'pocket') {
    if (opening.hinge === 'left') lo -= Math.min(2 * half, lo)
    else hi += Math.min(2 * half, lengthIn - hi)
  }
  return { lo, hi }
}

/** The stretch of its segment a device occupies: its footprint, or just its anchor. */
function deviceSpan(wall: Wall, device: Device): { lo: number; hi: number } {
  const lengthIn = segmentLength(wall, device.attachment?.segment_index ?? -1)
  const t = deviceAnchorT(wall, device)
  const footprint = effectiveDeviceFootprint(device)
  if (!footprint) return { lo: t, hi: t }
  const half = footprint.along_in / 2
  return { lo: clampSegmentT(t - half, lengthIn), hi: clampSegmentT(t + half, lengthIn) }
}

/** The point of its segment a dimension anchor draws at, as a stretch of no length. */
function anchorSpan(
  wall: Wall,
  anchor: { segment_index: number; t: number },
): { lo: number; hi: number } {
  const t = clampSegmentT(anchor.t, segmentLength(wall, anchor.segment_index))
  return { lo: t, hi: t }
}

/** An opening's centre as drawn: clamped so the whole opening stays on its segment. */
function openingCentre(wall: Wall, opening: Opening): number {
  return clampOpeningT(opening.t, opening.width_in, segmentLength(wall, opening.segment_index))
}

/** A device's position along its segment as drawn: clamped onto the segment. */
function deviceAnchorT(wall: Wall, device: Device): number {
  const segment = device.attachment?.segment_index ?? -1
  return clampSegmentT(device.attachment?.t ?? 0, segmentLength(wall, segment))
}

function segmentLength(wall: Wall, segment: number): number {
  return wallSegmentSpan(wall, segment)?.lengthIn ?? 0
}

/** How far along segment `segment` the foot of `point` lies, in inches from its start. */
function distanceAlong(wall: Wall, segment: number, point: Point): number {
  const span = wallSegmentSpan(wall, segment)
  if (!span) return 0
  return projectPointOnSegment(point, span.a, span.b).tRaw * span.lengthIn
}

/** A wall with no free ends: closed, or folded back onto its start. */
function isRingLike(wall: Wall): boolean {
  return wall.closed || isFoldedRing(wall)
}

/** Whether a free end of any other wall lies at `point`, so a derived corner would claim it. */
function anotherWallEndsAt(document: PlanDocument, wallId: string, point: Point): boolean {
  return document.walls.some((other) => {
    if (other.id === wallId || isRingLike(other) || other.vertices.length < 2) return false
    const ends = [other.vertices[0], other.vertices[other.vertices.length - 1]]
    return ends.some((end) => distance(end, point) <= COINCIDENCE_TOLERANCE_IN)
  })
}

/**
 * Whether one wall chain bevels at `vertex` rather than mitring — the same test
 * `offsetPolyline` applies. Two walls meeting there would instead leave square
 * caps with a filled wedge between them, and the caps' outlines would show.
 */
function bevelsAt(wall: Wall, previous: Point, vertex: Point, next: Point): boolean {
  const incoming = normalize(sub(vertex, previous))
  const outgoing = normalize(sub(next, vertex))
  if (Math.abs(cross(incoming, outgoing)) <= EPSILON) return dot(incoming, outgoing) <= 0
  for (const offset of wallFaceOffsets(wall.reference, wall.thickness_in)) {
    if (Math.abs(offset) <= EPSILON) continue
    const fromIncoming = add(vertex, scale(perpendicular(incoming), offset))
    const fromOutgoing = add(vertex, scale(perpendicular(outgoing), offset))
    const mitre = lineIntersection(fromIncoming, incoming, fromOutgoing, outgoing)
    if (!mitre || distance(mitre, vertex) > MITRE_LIMIT_FACTOR * Math.abs(offset)) return true
  }
  return false
}

/** A mitred corner between two wall ends, with the id the coincidence pass would give it. */
function corner(a: WallEndRef, b: WallEndRef): Joint {
  const ends = [a, b]
  return { id: cornerJointId(ends), kind: 'corner', ends, rule: 'miter' }
}

/**
 * The joint commands of an edit: every relation naming one of `wallIds` is
 * rewritten through `mapper` (ids re-derived from the new parties), consumed
 * relations are dropped, and `added` ones recorded. Relations the edit leaves
 * as they were are not touched.
 */
function jointCommands(
  document: PlanDocument,
  wallIds: ReadonlySet<string>,
  consumedJointIds: ReadonlySet<string>,
  mapper: RefMapper,
  added: readonly Joint[],
): { removals: EditorCommand[]; additions: EditorCommand[] } {
  const removed = new Set(consumedJointIds)
  const rewritten: Joint[] = []
  for (const joint of document.joints) {
    if (removed.has(joint.id) || !wallIdsOf(joint).some((id) => wallIds.has(id))) continue
    const next = rewriteJoint(document, joint, mapper)
    if (sameJson(next, joint)) continue
    removed.add(joint.id)
    rewritten.push(next)
  }
  const kept = new Set(
    document.joints.filter((joint) => !removed.has(joint.id)).map((joint) => joint.id),
  )
  const additions: Joint[] = []
  for (const joint of [...rewritten, ...added]) {
    if (kept.has(joint.id)) continue
    kept.add(joint.id)
    additions.push(joint)
  }
  return {
    removals: removed.size > 0 ? [{ type: 'removeJoints', jointIds: [...removed] }] : [],
    additions: additions.length > 0 ? [{ type: 'addJoints', joints: additions }] : [],
  }
}

function rewriteJoint(document: PlanDocument, joint: Joint, mapper: RefMapper): Joint {
  switch (joint.kind) {
    case 'corner': {
      const ends = joint.ends.map((ref) => mapper.end(ref))
      return { ...joint, id: cornerJointId(ends), ends }
    }
    case 'tee': {
      const end = mapper.end(joint.end)
      const host = mapper.body(joint.host, endPoint(document, joint.end))
      return { ...joint, id: teeJointId(end, host), end, host }
    }
    case 'flush': {
      const a = rewriteParty(document, joint.a, joint.b, mapper)
      const b = rewriteParty(document, joint.b, joint.a, mapper)
      return { ...joint, id: flushJointId(a.ref, b.ref), a, b }
    }
  }
}

/** One flush party rewritten; a body party is placed by where the other party's end sits. */
function rewriteParty(
  document: PlanDocument,
  party: FlushParty,
  other: FlushParty,
  mapper: RefMapper,
): FlushParty {
  const side = mapper.flips(party.ref.wall_id) ? oppositeSide(party.side) : party.side
  if (isEndRef(party.ref)) return { ref: mapper.end(party.ref), side }
  const along = isEndRef(other.ref) ? endPoint(document, other.ref) : null
  return { ref: mapper.body(party.ref, along), side }
}

/** The stored point of a wall end, or `null` when the wall is missing. */
function endPoint(document: PlanDocument, ref: WallEndRef): Point | null {
  const wall = document.walls.find((candidate) => candidate.id === ref.wall_id)
  if (!wall || wall.vertices.length === 0) return null
  return ref.end === 'start' ? wall.vertices[0] : wall.vertices[wall.vertices.length - 1]
}

/** Every wall-end party of a joint. */
function endRefsOf(joint: Joint): WallEndRef[] {
  switch (joint.kind) {
    case 'corner':
      return [...joint.ends]
    case 'tee':
      return [joint.end]
    case 'flush':
      return [joint.a.ref, joint.b.ref].filter(isEndRef)
  }
}

/** The end of `wallId` a two-wall corner names. */
function endOf(joint: CornerJoint, wallId: string): WallEnd {
  return joint.ends.find((ref) => ref.wall_id === wallId)?.end ?? 'start'
}

/**
 * Guide commands of an edit (spec S9): anchored guides follow `mapper`; a point
 * guide anchored at an end the edit consumes becomes a free guide on the line
 * it draws now, as deleting its wall would leave it.
 */
function guideCommands(
  document: PlanDocument,
  mapper: RefMapper,
  consumedEnds: ReadonlySet<string>,
): EditorCommand[] {
  let network: ResolvedNetwork | null = null
  const commands: EditorCommand[] = []
  for (const guide of document.guides) {
    let next: Guide = guide
    if (guide.kind === 'surface') {
      const ref = mapper.body({ wall_id: guide.wall_id, segment_index: guide.segment_index }, null)
      next = {
        ...guide,
        wall_id: ref.wall_id,
        segment_index: ref.segment_index,
        side: mapper.flips(guide.wall_id) ? oppositeSide(guide.side) : guide.side,
      }
    } else if (guide.kind === 'point') {
      if (consumedEnds.has(endKey(guide.anchor.wall_id, guide.anchor.end))) {
        network ??= resolveWallNetwork(document.walls, document.joints)
        const line = resolveGuideLine(guide, document.walls, network)
        if (!line) continue
        next = { id: guide.id, kind: 'free', origin: { ...line.point }, angle_deg: guide.angle_deg }
      } else {
        next = { ...guide, anchor: mapper.end(guide.anchor) }
      }
    }
    if (!sameJson(next, guide))
      commands.push({ type: 'updateGuide', guideId: guide.id, guide: next })
  }
  return commands
}

/**
 * Dimension commands of an edit (spec S8): each anchored end is rewritten by
 * `mapAnchor`, which returns the anchor unchanged for a wall the edit leaves
 * alone, or `null` to free the end at the point it resolves to now (an anchor
 * already naming nothing).
 */
function dimensionCommands(
  document: PlanDocument,
  mapAnchor: (anchor: DimensionAnchor) => DimensionAnchor | null,
): EditorCommand[] {
  let network: ResolvedNetwork | null = null
  const pointOf = (anchor: DimensionAnchor): Point | null => {
    network ??= resolveWallNetwork(document.walls, document.joints)
    return resolveDimensionAnchor(anchor, document.walls, network)
  }
  const commands: EditorCommand[] = []
  for (const dimension of document.dimensions) {
    let next: Dimension = dimension
    if (dimension.anchor1) {
      const anchor1 = mapAnchor(dimension.anchor1)
      next = { ...next, anchor1, p1: anchor1 ? next.p1 : (pointOf(dimension.anchor1) ?? next.p1) }
    }
    if (dimension.anchor2) {
      const anchor2 = mapAnchor(dimension.anchor2)
      next = { ...next, anchor2, p2: anchor2 ? next.p2 : (pointOf(dimension.anchor2) ?? next.p2) }
    }
    if (!sameJson(next, dimension)) {
      commands.push({ type: 'updateDimension', dimensionId: dimension.id, dimension: next })
    }
  }
  return commands
}

function oppositeEnd(end: WallEnd): WallEnd {
  return end === 'start' ? 'end' : 'start'
}

function oppositeSide(side: WallSide): WallSide {
  return side === 'left' ? 'right' : 'left'
}

function oppositeBevelEnd(end: BevelEnd): BevelEnd {
  return end === 'arriving' ? 'departing' : 'arriving'
}

/** The reference a wall drawn the other way needs to keep its body where it is. */
function mirrored(reference: WallReference): WallReference {
  if (reference === 'left') return 'right'
  if (reference === 'right') return 'left'
  return reference
}

function sortedUnique(values: readonly number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b)
}

/** Structural equality of plain document records (no functions, no cycles). */
function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
