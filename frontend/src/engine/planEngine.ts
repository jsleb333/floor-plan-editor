import { applyCommand, invertCommand } from '@/engine/commands'
import type { DeviceWireOptions, EditorCommand } from '@/engine/commands'
import { planApplyDeviceDefaultLoad, planSetDeviceDefaultLoad } from '@/engine/deviceDefaults'
import type { DeviceDefaultPlan } from '@/engine/deviceDefaults'
import { devicesRemovedWith, wiresTouching } from '@/engine/deviceRemoval'
import { wireCircuitRefusal } from '@/engine/wireCircuits'
import { planJoinWalls, planSplitWall } from '@/engine/wallSplitJoin'
import type { WallEditPlan } from '@/engine/wallSplitJoin'
import type { Dimension, Guide, Joint, PlanDocument, Point, TeeJoint, Wall } from '@/types/plan'
import {
  COINCIDENCE_TOLERANCE_IN,
  EPSILON,
  cornerJointId,
  cross,
  deriveJoints,
  followEndpoints,
  normalize,
  resolveDimension,
  resolveDimensionAnchor,
  resolveGuideLine,
  resolveWallNetwork,
  solveConstraints,
  standingParts,
  sub,
  teeOverhangIn,
  violations,
  wallIdsOf,
  wallSegmentSpan,
  wireEndpoint,
} from '@/utils/geometry'
import type { WireEnds } from '@/utils/geometry'
import { planWireBridges } from '@/utils/wireBridging'

/** Guides store their angle in degrees; the resolved geometry reports directions. */
const RAD_TO_DEG = 180 / Math.PI

/**
 * One primitive command as applied, with the command that reverts it. `null`
 * marks a command that is applied but never enters the undo history (viewport,
 * active tool and mode, plan settings other than the default loads).
 */
export interface AppliedCommand {
  command: EditorCommand
  inverse: EditorCommand | null
}

/** A document after an edit, and the primitive commands that produced it, in order. */
export interface EngineResult {
  document: PlanDocument
  applied: AppliedCommand[]
  /**
   * Why commands that applied nothing were refused (a split through a door, a
   * join of walls that do not meet), in order. Empty when everything applied.
   */
  refusals: string[]
}

/** The outcome of one command run through the engine. */
export interface CommandResult extends EngineResult {
  /**
   * The command implied more than itself (a cascade, or the wall constraint
   * step), so it must land as ONE undo step whose new relations are adopted
   * when it closes.
   */
  compound: boolean
}

/**
 * A wire's shape when the current transaction first moved one of its devices:
 * its endpoints and the control points drawn against them.
 */
export interface WireBaseline {
  ends: WireEnds
  controlPoints: Point[]
}

/**
 * What the engine remembers for the length of one transaction (a drag, a CLI
 * batch), so that its outcome depends on where the transaction started and
 * ended rather than on the way there. The caller owns it: opens it with
 * {@link beginGesture}, passes it to every command of the transaction and to
 * {@link settleRelations}, then discards it.
 */
export interface EditGesture {
  /** The document as the transaction found it. */
  readonly start: PlanDocument
  /**
   * Per wire id, the shape every reshape starts from (spec W3): squeezing a
   * wire to nothing on the way (its two ends meeting) does not lose its curve.
   */
  readonly wireBaselines: Map<string, WireBaseline>
  /** Walls the transaction's own commands edited, not those the constraint step moved. */
  readonly editedWallIds: Set<string>
  /**
   * Relations that had already come apart at the start, in whole or in part,
   * with what is left of each. Worked out at the first wall edit.
   */
  loosened: ReadonlyMap<Joint, readonly Joint[]> | null
  /** The wall edit being repeated, `null` before the first one. */
  wallEdit: RepeatedWallEdit | null
}

/**
 * Consecutive edits of the same walls, such as one per pointer move of a drag.
 * Each is solved from the walls as the first one found them, so what follows
 * ends up in the same place whatever the edits in between were.
 *
 * It goes on only while `walls` and `joints` are the document's own arrays:
 * whatever else changes a wall or a relation replaces them, and the next edit
 * then starts over from what that change left.
 */
export interface RepeatedWallEdit {
  /** The walls each edit places; the constraint step holds them. */
  readonly editedWallIds: ReadonlySet<string>
  /** Every wall by id, as the first edit found it. */
  readonly wallsBefore: ReadonlyMap<string, Wall>
  /** The document's walls as the last edit left them. */
  walls: readonly Wall[]
  /** The document's relations, unchanged since the first edit. */
  readonly joints: readonly Joint[]
}

/** Opens a transaction on `document`; see {@link EditGesture}. */
export function beginGesture(document: PlanDocument): EditGesture {
  return {
    start: document,
    wireBaselines: new Map(),
    editedWallIds: new Set(),
    loosened: null,
    wallEdit: null,
  }
}

/** Mutable accumulator threaded through one engine call. */
interface Run {
  document: PlanDocument
  applied: AppliedCommand[]
  refusals: string[]
  gesture: EditGesture
}

/**
 * Applies `command` with every rule that keeps the plan consistent: removals
 * cascade to what depends on the removed element, and a reshaped wall pulls
 * the walls joined to it back into their relations, and a command that moves
 * devices carries the curves of their wires along (spec W3). Relations are
 * neither adopted nor dropped here, because a drag issues one command per
 * pointer move; see {@link settleRelations}.
 *
 * @param document The document to edit.
 * @param command The command to apply.
 * @param gesture The open transaction; pass the same one to every command of
 *   it. Defaults to a fresh one, which makes the command its own transaction.
 */
export function executeCommand(
  document: PlanDocument,
  command: EditorCommand,
  gesture: EditGesture = beginGesture(document),
): CommandResult {
  const run: Run = { document, applied: [], refusals: [], gesture }
  const compound = expand(run, command)
  return { document: run.document, applied: run.applied, refusals: run.refusals, compound }
}

/**
 * Makes the recorded relations match where a transaction leaves the walls, once,
 * when it closes: drops those the user's own edits pulled apart, then adopts
 * the new ones ({@link adoptRelations}).
 *
 * Only relations naming a wall the transaction edited itself can go, and only
 * once the constraint step could not keep them (`docs/WALL_NETWORK.md` §10a).
 * Done at the end, so an end dragged off its host and back keeps its T.
 *
 * @param document The document as the transaction's commands left it.
 * @param gesture The transaction.
 * @param touchedWallIds Every wall it created or reshaped, neighbours included.
 */
export function settleRelations(
  document: PlanDocument,
  gesture: EditGesture,
  touchedWallIds: readonly string[],
): EngineResult {
  const run: Run = { document, applied: [], refusals: [], gesture }
  settleInto(run, touchedWallIds)
  return run
}

/**
 * Records the relations the geometry of `touchedWallIds` now implies but the
 * document does not hold yet: a wall that ends on another becomes attached to
 * it.
 *
 * Merge only: a relation the derivation no longer sees is left in place; which
 * of those to drop is for {@link settleRelations}. Ids are derived from the
 * parties, so a relation the document already has is recognised rather than
 * duplicated.
 */
export function adoptRelations(
  document: PlanDocument,
  touchedWallIds: readonly string[],
): EngineResult {
  const run: Run = { document, applied: [], refusals: [], gesture: beginGesture(document) }
  adoptInto(run, touchedWallIds)
  return run
}

/** Wall ids the given commands created or reshaped. */
export function wallsTouchedBy(commands: readonly EditorCommand[]): string[] {
  const ids = new Set<string>()
  for (const command of commands) {
    if (command.type === 'updateWall') ids.add(command.wallId)
    else if (command.type === 'addWall') ids.add(command.wall.id)
  }
  return [...ids]
}

/**
 * Applies `commands` as one transaction: each through {@link executeCommand},
 * then {@link settleRelations} once for every wall the batch touched.
 */
export function applyBatch(
  document: PlanDocument,
  commands: readonly EditorCommand[],
): EngineResult {
  const run: Run = { document, applied: [], refusals: [], gesture: beginGesture(document) }
  for (const command of commands) expand(run, command)
  settleInto(run, wallsTouchedBy(run.applied.map((entry) => entry.command)))
  return run
}

/**
 * Applies `commands` exactly as written: no cascade, no constraint step, no
 * relation adoption. For replaying primitive commands the engine already
 * expanded, such as the inverses of an earlier batch, where re-running the
 * rules could re-derive what the inverses just took away.
 */
export function replayCommands(
  document: PlanDocument,
  commands: readonly EditorCommand[],
): EngineResult {
  const run: Run = { document, applied: [], refusals: [], gesture: beginGesture(document) }
  for (const command of commands) applyPrimitive(run, command)
  return run
}

function applyPrimitive(run: Run, command: EditorCommand): void {
  const inverse = invertCommand(run.document, command)
  if (inverse === undefined) return
  run.document = applyCommand(run.document, command)
  run.applied.push({ command, inverse })
}

/** Applies `command` and whatever it implies; returns whether it was compound. */
function expand(run: Run, command: EditorCommand): boolean {
  switch (command.type) {
    case 'removeWall':
      return expandRemoveWall(run, command)
    case 'removeDevice':
      return removeDevices(run, new Set([command.deviceId]), command)
    case 'removeCircuit':
      return expandRemoveCircuit(run, command)
    case 'updateWall':
      return reshapeWalls(run, [command])
    case 'updateWalls':
      return reshapeWalls(
        run,
        command.walls.map((wall) => ({ type: 'updateWall', wallId: wall.id, wall })),
      )
    case 'updateDevice': {
      const endsBefore = wireEndsOf(run.document)
      applyPrimitive(run, command)
      return followMovedDevices(run, endsBefore)
    }
    case 'splitWall':
      return applyPlan(run, planSplitWall(run.document, command))
    case 'joinWalls':
      return applyPlan(run, planJoinWalls(run.document, command))
    case 'setDeviceDefaultLoad':
      return applyPlan(run, planSetDeviceDefaultLoad(run.document, command))
    case 'applyDeviceDefaultLoad':
      return applyPlan(run, planApplyDeviceDefaultLoad(run.document, command))
    case 'addDimension':
    case 'updateDimension':
      applyPrimitive(run, { ...command, dimension: withLiveEnds(run.document, command.dimension) })
      return false
    case 'addWire':
      return applyWireEdit(run, command, wireCircuitRefusal(run.document, command.wire))
    case 'updateWire': {
      const previous = run.document.wires.find((wire) => wire.id === command.wireId)
      const rewired =
        previous !== undefined &&
        (previous.circuit_id !== command.wire.circuit_id ||
          previous.from_device_id !== command.wire.from_device_id ||
          previous.to_device_id !== command.wire.to_device_id)
      const refusal = rewired
        ? wireCircuitRefusal(run.document, command.wire, command.wireId)
        : null
      if (refusal === null) {
        // A direct edit of the curve is the shape later device moves start from.
        run.gesture.wireBaselines.delete(command.wireId)
      }
      return applyWireEdit(run, command, refusal)
    }
    default:
      applyPrimitive(run, command)
      return false
  }
}

/**
 * Applies every wall edit before the constraint step runs, once, with all of
 * those walls held where the edits put them. Solving after each one instead
 * would tilt the walls still waiting for theirs, and slide what stands on them.
 *
 * Edits of the same walls in a row replace one another ({@link RepeatedWallEdit}).
 */
function reshapeWalls(
  run: Run,
  edits: readonly Extract<EditorCommand, { type: 'updateWall' }>[],
): boolean {
  const endsBefore = wireEndsOf(run.document)
  const wallEdit = wallEditOf(run, new Set(edits.map((edit) => edit.wallId)))
  for (const edit of edits) {
    applyPrimitive(run, edit)
    run.gesture.editedWallIds.add(edit.wallId)
  }
  applyConstraints(run, wallEdit)
  wallEdit.walls = run.document.walls
  followMovedDevices(run, endsBefore)
  return true
}

/** The edit under way if this one repeats it, else a new one; see {@link RepeatedWallEdit}. */
function wallEditOf(run: Run, editedWallIds: ReadonlySet<string>): RepeatedWallEdit {
  const { walls, joints } = run.document
  const current = run.gesture.wallEdit
  if (
    current &&
    current.walls === walls &&
    current.joints === joints &&
    current.editedWallIds.size === editedWallIds.size &&
    [...editedWallIds].every((id) => current.editedWallIds.has(id))
  ) {
    return current
  }
  const started = { editedWallIds, wallsBefore: wallsById(run.document), walls, joints }
  run.gesture.wallEdit = started
  return started
}

/** Applies a wire edit unless the one-circuit rule refuses it, then records why. */
function applyWireEdit(run: Run, command: EditorCommand, refusal: string | null): boolean {
  if (refusal === null) applyPrimitive(run, command)
  else run.refusals.push(refusal)
  return false
}

/**
 * Applies a planned edit's primitives exactly as planned: a split or join, or a
 * change of default loads, moves nothing that is drawn, so neither the
 * constraint step nor the wire reshaping has anything to do. A refused plan applies nothing and records why.
 */
function applyPlan(run: Run, plan: WallEditPlan | DeviceDefaultPlan): boolean {
  if (!plan.ok) {
    run.refusals.push(plan.reason)
    return false
  }
  for (const command of plan.commands) applyPrimitive(run, command)
  return true
}

/**
 * A wall takes its openings and attached devices with it (spec §4.2: nothing
 * floats); the devices go together through the device cascade, so their wires
 * are deleted or, across all of them, reconnected (spec W5).
 * Guides and dimension ends anchored to the wall are the exception: they
 * degrade instead of dying with it, and so do the corners of three walls or more
 * it was part of.
 */
function expandRemoveWall(
  run: Run,
  command: Extract<EditorCommand, { type: 'removeWall' }>,
): boolean {
  const hostedOpenings = run.document.openings.filter(
    (opening) => opening.wall_id === command.wallId,
  )
  const hostedDeviceIds = devicesRemovedWith(run.document, new Set([command.wallId]), new Set())
  const freedGuides = guidesFreedBy(run.document, command.wallId)
  const freedDimensions = dimensionsFreedBy(run.document, command.wallId)
  const compound =
    hostedOpenings.length > 0 ||
    hostedDeviceIds.size > 0 ||
    freedGuides.length > 0 ||
    freedDimensions.length > 0
  for (const opening of hostedOpenings) {
    applyPrimitive(run, { type: 'removeOpening', openingId: opening.id })
  }
  removeDevices(run, hostedDeviceIds, command)
  for (const guide of freedGuides) {
    applyPrimitive(run, { type: 'updateGuide', guideId: guide.id, guide })
  }
  for (const dimension of freedDimensions) {
    applyPrimitive(run, { type: 'updateDimension', dimensionId: dimension.id, dimension })
  }
  const related = releaseRelations(run, command.wallId)
  applyPrimitive(run, { type: 'removeWall', wallId: command.wallId })
  return compound || related
}

/**
 * Takes a wall about to be deleted out of its relations: they go, except that
 * the other walls of a corner keep a smaller one where they still meet, so they
 * go on following each other. It takes the old one's place in the list, which
 * the solver reads in order, and undo restores that order. Returns whether the
 * wall had any relation.
 */
function releaseRelations(run: Run, wallId: string): boolean {
  const { joints } = run.document
  const released = joints.filter((joint) => wallIdsOf(joint).includes(wallId))
  if (released.length === 0) return false
  const walls = wallsById(run.document)
  const known = new Set(joints.filter((joint) => !released.includes(joint)).map(relationIdOf))
  const added: Joint[] = []
  const positions: number[] = []
  let position = 0
  for (const joint of joints) {
    if (!released.includes(joint)) {
      position += 1
      continue
    }
    for (const part of partsWithout(joint, wallId, walls)) {
      if (known.has(part.id)) continue
      known.add(part.id)
      added.push(part)
      positions.push(position)
      position += 1
    }
  }
  applyPrimitive(run, { type: 'removeJoints', jointIds: released.map((joint) => joint.id) })
  if (added.length > 0) applyPrimitive(run, { type: 'addJoints', joints: added, positions })
  return true
}

/** What `joint` still relates without `wallId`: the corners of the other walls that meet there. */
function partsWithout(
  joint: Joint,
  wallId: string,
  walls: ReadonlyMap<string, Wall>,
): readonly Joint[] {
  if (joint.kind !== 'corner') return []
  const ends = joint.ends.filter((ref) => ref.wall_id !== wallId)
  return standingParts({ ...joint, id: cornerJointId(ends), ends }, walls).filter(
    (part) => new Set(wallIdsOf(part)).size > 1,
  )
}

/** The id a corner's parties give it, whatever it is recorded under; others keep their own. */
function relationIdOf(joint: Joint): string {
  return joint.kind === 'corner' ? cornerJointId(joint.ends) : joint.id
}

/**
 * Devices take every control link naming them, and their wires unless the
 * command asks to `reconnect` them: then each circuit is bridged around the
 * whole set (spec W5). Returns whether anything beyond the devices went.
 */
function removeDevices(
  run: Run,
  deviceIds: ReadonlySet<string>,
  command: DeviceWireOptions & { type: 'removeWall' | 'removeDevice' },
): boolean {
  const touchingWires = wiresTouching(run.document, deviceIds)
  const referencingLinks = run.document.control_links.filter(
    (link) => deviceIds.has(link.switch_id) || deviceIds.has(link.target_id),
  )
  const bridgeIds = (command.bridgeWireIds ?? []).values()
  const bridges =
    command.wires === 'reconnect'
      ? planWireBridges(
          run.document.wires,
          deviceIds,
          () => {
            const id = bridgeIds.next().value
            if (id === undefined) throw new Error(`${command.type}: not enough bridgeWireIds`)
            return id
          },
          (id) =>
            wireEndpoint(
              run.document.devices.find((device) => device.id === id),
              run.document.walls,
            ),
        )
      : []
  for (const wire of touchingWires) applyPrimitive(run, { type: 'removeWire', wireId: wire.id })
  for (const bridge of bridges) applyPrimitive(run, { type: 'addWire', wire: bridge })
  for (const link of referencingLinks) {
    applyPrimitive(run, { type: 'removeControlLink', linkId: link.id })
  }
  for (const deviceId of deviceIds) applyPrimitive(run, { type: 'removeDevice', deviceId })
  return touchingWires.length > 0 || referencingLinks.length > 0
}

/** A circuit takes its wires (spec C1/§5.6). */
function expandRemoveCircuit(
  run: Run,
  command: Extract<EditorCommand, { type: 'removeCircuit' }>,
): boolean {
  const circuitWires = run.document.wires.filter((wire) => wire.circuit_id === command.circuitId)
  for (const wire of circuitWires) applyPrimitive(run, { type: 'removeWire', wireId: wire.id })
  applyPrimitive(run, command)
  return circuitWires.length > 0
}

/**
 * Pulls the relations disturbed by `wallEdit` back into truth (spec S1b/S3a):
 * the neighbours a corner, T or shared surface binds to the edited walls move to
 * suit. The document stays the truth about where every wall is, so nothing
 * downstream needs a correction pass (`docs/WALL_NETWORK.md` §5).
 *
 * The other walls are solved from where the edit found them, not from where its
 * previous repeat left them; one that no longer has to move goes back there.
 *
 * A relation that was already apart when the transaction started pulls nothing:
 * restoring it would move a wall the user left elsewhere, by any distance.
 *
 * The seeds go in document order, so the outcome does not depend on the order
 * the walls were selected or listed in.
 */
function applyConstraints(run: Run, { editedWallIds, wallsBefore }: RepeatedWallEdit): void {
  const { gesture } = run
  const loosened = (gesture.loosened ??= loosenedRelations(gesture.start))
  const joints = run.document.joints.flatMap((joint) => loosened.get(joint) ?? [joint])
  const current = run.document.walls
  const walls = current.map((wall) =>
    editedWallIds.has(wall.id) ? wall : (wallsBefore.get(wall.id) ?? wall),
  )
  const seedWallIds = current.flatMap((wall) => (editedWallIds.has(wall.id) ? [wall.id] : []))
  const { moved } = solveConstraints(walls, joints, seedWallIds, editedWallIds)
  current.forEach((wall, index) => {
    const before = walls[index]
    const solved = moved.get(wall.id)
    const target = solved && !sameVertices(solved, before) ? solved : before
    if (target === wall || (target !== before && sameVertices(target, wall))) return
    applyPrimitive(run, { type: 'updateWall', wallId: wall.id, wall: target })
  })
}

function sameVertices(a: Wall, b: Wall): boolean {
  return (
    a.vertices.length === b.vertices.length &&
    a.vertices.every(({ x, y }, index) => x === b.vertices[index].x && y === b.vertices[index].y)
  )
}

/** The relations of `document` that have come apart, with what is left standing of each. */
function loosenedRelations(document: PlanDocument): Map<Joint, readonly Joint[]> {
  const walls = wallsById(document)
  const loosened = new Map<Joint, readonly Joint[]>()
  for (const joint of document.joints) {
    const parts = standingParts(joint, walls)
    if (!parts.includes(joint)) loosened.set(joint, parts)
  }
  return loosened
}

function wallsById(document: PlanDocument): Map<string, Wall> {
  return new Map(document.walls.map((wall) => [wall.id, wall]))
}

/** Live endpoint positions of every wire whose two devices resolve. */
function wireEndsOf(document: PlanDocument): Map<string, WireEnds> {
  const ends = new Map<string, WireEnds>()
  if (document.wires.length === 0) return ends
  const devices = new Map(document.devices.map((device) => [device.id, device]))
  for (const wire of document.wires) {
    const from = wireEndpoint(devices.get(wire.from_device_id), document.walls)
    const to = wireEndpoint(devices.get(wire.to_device_id), document.walls)
    if (from && to) ends.set(wire.id, { from, to })
  }
  return ends
}

function sameEnds(a: WireEnds, b: WireEnds): boolean {
  return a.from.x === b.from.x && a.from.y === b.from.y && a.to.x === b.to.x && a.to.y === b.to.y
}

/**
 * Wire endpoints are the live device positions, but the interior control
 * points are absolute: every wire an end of which moved since `endsBefore` gets
 * its control points carried along proportionally (spec W3), from the shape it
 * had when the transaction first moved it. A wire whose end was unresolved a
 * moment ago (a host segment squeezed to nothing mid-drag) still reshapes from
 * that baseline. Returns whether any wire was reshaped.
 */
function followMovedDevices(run: Run, endsBefore: ReadonlyMap<string, WireEnds>): boolean {
  const endsAfter = wireEndsOf(run.document)
  let reshaped = false
  for (const wire of run.document.wires) {
    const after = endsAfter.get(wire.id)
    if (!after) continue
    const before = endsBefore.get(wire.id)
    if (before && sameEnds(before, after)) continue
    let baseline = run.gesture.wireBaselines.get(wire.id)
    if (!baseline) {
      if (!before) continue
      baseline = { ends: before, controlPoints: wire.control_points }
      run.gesture.wireBaselines.set(wire.id, baseline)
    }
    applyPrimitive(run, {
      type: 'updateWire',
      wireId: wire.id,
      wire: {
        ...wire,
        control_points: sameEnds(baseline.ends, after)
          ? baseline.controlPoints
          : followEndpoints(baseline.controlPoints, baseline.ends, after),
      },
    })
    reshaped = true
  }
  return reshaped
}

function settleInto(run: Run, touchedWallIds: readonly string[]): void {
  dropBrokenRelations(run)
  const { start, editedWallIds } = run.gesture
  const wallsBefore = wallsById(start)
  const walls = wallsById(run.document)
  // A wall that followed and came back was not touched, whatever its route.
  adoptInto(
    run,
    touchedWallIds.filter((id) => editedWallIds.has(id) || wallsBefore.get(id) !== walls.get(id)),
  )
}

/**
 * Drops the relations of the walls the transaction edited that no longer stand,
 * keeping the smaller corner of the walls that still meet when one left.
 */
function dropBrokenRelations(run: Run): void {
  const { start, editedWallIds } = run.gesture
  if (editedWallIds.size === 0) return
  const wallsBefore = wallsById(start)
  const walls = wallsById(run.document)
  const broken: string[] = []
  const left: Joint[] = []
  for (const joint of run.document.joints) {
    if (!wallIdsOf(joint).some((id) => editedWallIds.has(id))) continue
    const parts =
      joint.kind === 'tee' && slidOffHost(joint, wallsBefore, walls)
        ? []
        : standingParts(joint, walls)
    if (parts.includes(joint)) continue
    broken.push(joint.id)
    left.push(...parts)
  }
  if (broken.length === 0) return
  applyPrimitive(run, { type: 'removeJoints', jointIds: broken })
  const known = new Set(run.document.joints.map((joint) => joint.id))
  const added = left.filter((joint) => {
    if (known.has(joint.id)) return false
    known.add(joint.id)
    return true
  })
  if (added.length > 0) applyPrimitive(run, { type: 'addJoints', joints: added })
}

/**
 * Whether the transaction took a T's end past the end of its host segment, still
 * in line with it. An end may stand up to a host thickness past, and one placed
 * at the outer corner of a sharp bend stands farther; that one only goes when it
 * moves farther still.
 */
function slidOffHost(
  joint: TeeJoint,
  wallsBefore: ReadonlyMap<string, Wall>,
  walls: ReadonlyMap<string, Wall>,
): boolean {
  const host = walls.get(joint.host.wall_id)
  const before = teeOverhangIn(joint, wallsBefore)
  const now = teeOverhangIn(joint, walls)
  if (!host || before === null || now === null) return false
  return now > host.thickness_in && now > before + COINCIDENCE_TOLERANCE_IN
}

function adoptInto(run: Run, touchedWallIds: readonly string[]): void {
  if (touchedWallIds.length === 0) return
  const touched = new Set(touchedWallIds)
  const known = new Set(run.document.joints.map((joint) => joint.id))
  const standing = standingTees(run.document)
  const walls = wallsById(run.document)
  const corners = run.document.joints.filter((joint) => joint.kind === 'corner').map(wallIdsOf)
  const added = deriveJoints(run.document.walls).filter(
    (joint) =>
      !known.has(joint.id) &&
      wallIdsOf(joint).some((id) => touched.has(id)) &&
      !(
        joint.kind === 'tee' &&
        standing.some((recorded) => isOtherSideOfCorner(recorded, joint, walls, corners))
      ),
  )
  if (added.length > 0) applyPrimitive(run, { type: 'addJoints', joints: added })
}

/**
 * Every recorded T that is still true: it holds, and the end still stands within
 * a host thickness of the recorded segment.
 */
function standingTees(document: PlanDocument): TeeJoint[] {
  const walls = wallsById(document)
  const broken = new Set(violations(document.walls, document.joints))
  return document.joints.filter((joint): joint is TeeJoint => {
    if (joint.kind !== 'tee' || broken.has(joint.id)) return false
    const host = walls.get(joint.host.wall_id)
    const overhang = teeOverhangIn(joint, walls)
    return host !== undefined && overhang !== null && overhang <= host.thickness_in
  })
}

/**
 * Whether a derived T only names the other side of the corner a recorded one
 * already stands at: another segment of the same host, or a wall turning away
 * where it meets the host.
 *
 * Near such a corner an end is as close to one side as to the other, so the
 * derivation may name the one that was not recorded. Adopting that one too would
 * pull the end two ways at the next edit and tilt the wall.
 */
function isOtherSideOfCorner(
  recorded: TeeJoint,
  derived: TeeJoint,
  walls: ReadonlyMap<string, Wall>,
  corners: readonly (readonly string[])[],
): boolean {
  if (recorded.end.wall_id !== derived.end.wall_id || recorded.end.end !== derived.end.end) {
    return false
  }
  const [hostId, otherId] = [recorded.host.wall_id, derived.host.wall_id]
  if (hostId === otherId) return true
  if (!corners.some((ids) => ids.includes(hostId) && ids.includes(otherId))) return false
  const directions = [recorded.host, derived.host].map(({ wall_id, segment_index }) => {
    const wall = walls.get(wall_id)
    const span = wall && wallSegmentSpan(wall, segment_index)
    return span ? normalize(sub(span.b, span.a)) : null
  })
  const [a, b] = directions
  return a != null && b != null && Math.abs(cross(a, b)) > EPSILON
}

/** Whether a guide's geometry is derived from the given wall (spec S9). */
function guideAnchorsTo(guide: Guide, wallId: string): boolean {
  switch (guide.kind) {
    case 'surface':
      return guide.wall_id === wallId
    case 'point':
      return guide.anchor.wall_id === wallId
    case 'free':
      return false
  }
}

/**
 * The guides anchored to `wallId`, rewritten as FREE guides on the exact line
 * they occupy right now (spec S9).
 *
 * Deleting a wall must neither take its construction lines with it — the user
 * placed them deliberately, and they often outlive the wall they were measured
 * from — nor leave them naming a wall the document no longer contains. Keeping
 * the world line and dropping the relation is the only outcome that is both.
 * A guide whose anchor is ALREADY broken resolves to nothing and is left
 * untouched: there is no line to preserve.
 */
function guidesFreedBy(document: PlanDocument, wallId: string): Guide[] {
  const anchored = document.guides.filter((guide) => guideAnchorsTo(guide, wallId))
  if (anchored.length === 0) return []
  const network = resolveWallNetwork(document.walls, document.joints)
  const freed: Guide[] = []
  for (const guide of anchored) {
    const line = resolveGuideLine(guide, document.walls, network)
    if (!line) continue
    freed.push({
      id: guide.id,
      kind: 'free',
      origin: { ...line.point },
      angle_deg: Math.atan2(line.dir.y, line.dir.x) * RAD_TO_DEG,
    })
  }
  return freed
}

/**
 * `dimension` with the stored point of each anchored end set to where that end
 * resolves now (spec S8). The anchor stays the truth; this only keeps the
 * stored point a faithful fallback — the position the end had when the
 * dimension was last written — whoever wrote it, the editor or the CLI.
 */
function withLiveEnds(document: PlanDocument, dimension: Dimension): Dimension {
  const needsNetwork = [dimension.anchor1, dimension.anchor2].some(
    (anchor) => anchor?.kind === 'face_end' || anchor?.kind === 'face_corner',
  )
  const network = needsNetwork ? resolveWallNetwork(document.walls, document.joints) : undefined
  return resolveDimension(dimension, document.walls, network)
}

/**
 * The dimensions with an end anchored to `wallId`, rewritten with those ends
 * FREE at the point they resolve to right now (spec S8): deleting a wall must
 * neither delete the dimensions measured from it nor leave them naming a wall
 * that is gone. An anchor that already resolves nowhere keeps its stored point.
 */
function dimensionsFreedBy(document: PlanDocument, wallId: string): Dimension[] {
  const anchored = document.dimensions.filter(
    (dimension) => dimension.anchor1?.wall_id === wallId || dimension.anchor2?.wall_id === wallId,
  )
  if (anchored.length === 0) return []
  const network = resolveWallNetwork(document.walls, document.joints)
  const freeEnd = (dimension: Dimension, end: 1 | 2): Dimension => {
    const anchor = end === 1 ? dimension.anchor1 : dimension.anchor2
    if (anchor?.wall_id !== wallId) return dimension
    const point = resolveDimensionAnchor(anchor, document.walls, network)
    return end === 1
      ? { ...dimension, anchor1: null, p1: point ?? dimension.p1 }
      : { ...dimension, anchor2: null, p2: point ?? dimension.p2 }
  }
  return anchored.map((dimension) => freeEnd(freeEnd(dimension, 1), 2))
}
