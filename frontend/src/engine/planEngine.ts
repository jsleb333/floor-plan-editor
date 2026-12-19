import { applyCommand, invertCommand } from '@/engine/commands'
import type { EditorCommand } from '@/engine/commands'
import type { Guide, PlanDocument } from '@/types/plan'
import {
  deriveJoints,
  resolveGuideLine,
  resolveWallNetwork,
  solveConstraints,
  wallIdsOf,
} from '@/utils/geometry'

/** Guides store their angle in degrees; the resolved geometry reports directions. */
const RAD_TO_DEG = 180 / Math.PI

/**
 * One primitive command as applied, with the command that reverts it. `null`
 * marks a command that is applied but never enters the undo history (viewport,
 * active tool and mode, plan settings).
 */
export interface AppliedCommand {
  command: EditorCommand
  inverse: EditorCommand | null
}

/** A document after an edit, and the primitive commands that produced it, in order. */
export interface EngineResult {
  document: PlanDocument
  applied: AppliedCommand[]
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

/** Mutable accumulator threaded through one engine call. */
interface Run {
  document: PlanDocument
  applied: AppliedCommand[]
}

/**
 * Applies `command` with every rule that keeps the plan consistent: removals
 * cascade to what depends on the removed element, and a reshaped wall pulls
 * the walls joined to it back into their relations. Relations are NOT adopted
 * here, because a drag issues one command per pointer move; see
 * {@link adoptRelations}.
 */
export function executeCommand(document: PlanDocument, command: EditorCommand): CommandResult {
  const run: Run = { document, applied: [] }
  const compound = expand(run, command)
  return { document: run.document, applied: run.applied, compound }
}

/**
 * Records the relations the geometry of `touchedWallIds` now implies but the
 * document does not hold yet: a wall that ends on another becomes attached to
 * it.
 *
 * Merge only: a relation the derivation no longer sees is left in place, since
 * keeping connected walls connected is the point (spec S3) and the constraint
 * step is what re-satisfies it. Ids are derived from the parties, so a relation
 * the document already has is recognised rather than duplicated. Call it once
 * per gesture or batch, where the geometry means something
 * (`docs/WALL_NETWORK.md` §6).
 */
export function adoptRelations(
  document: PlanDocument,
  touchedWallIds: readonly string[],
): EngineResult {
  const run: Run = { document, applied: [] }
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
 * then {@link adoptRelations} once for every wall the batch touched.
 */
export function applyBatch(
  document: PlanDocument,
  commands: readonly EditorCommand[],
): EngineResult {
  const run: Run = { document, applied: [] }
  for (const command of commands) expand(run, command)
  adoptInto(run, wallsTouchedBy(run.applied.map((entry) => entry.command)))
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
      return expandRemoveDevice(run, command)
    case 'removeCircuit':
      return expandRemoveCircuit(run, command)
    case 'updateWall':
      applyPrimitive(run, command)
      applyConstraints(run, [command.wallId])
      return true
    default:
      applyPrimitive(run, command)
      return false
  }
}

/**
 * A wall takes its openings and attached devices with it (spec §4.2: nothing
 * floats); each device goes through its own cascade, so its wires and links go
 * too. Guides anchored to the wall are the exception: they degrade instead of
 * dying with it.
 */
function expandRemoveWall(
  run: Run,
  command: Extract<EditorCommand, { type: 'removeWall' }>,
): boolean {
  const hostedOpenings = run.document.openings.filter(
    (opening) => opening.wall_id === command.wallId,
  )
  const hostedDevices = run.document.devices.filter(
    (device) => device.attachment?.wall_id === command.wallId,
  )
  const freedGuides = guidesFreedBy(run.document, command.wallId)
  const compound = hostedOpenings.length > 0 || hostedDevices.length > 0 || freedGuides.length > 0
  for (const opening of hostedOpenings) {
    applyPrimitive(run, { type: 'removeOpening', openingId: opening.id })
  }
  for (const device of hostedDevices) {
    expandRemoveDevice(run, { type: 'removeDevice', deviceId: device.id })
  }
  for (const guide of freedGuides) {
    applyPrimitive(run, { type: 'updateGuide', guideId: guide.id, guide })
  }
  applyPrimitive(run, command)
  return compound
}

/** A device takes every wire touching it and every control link naming it (spec W5). */
function expandRemoveDevice(
  run: Run,
  command: Extract<EditorCommand, { type: 'removeDevice' }>,
): boolean {
  const touchingWires = run.document.wires.filter(
    (wire) => wire.from_device_id === command.deviceId || wire.to_device_id === command.deviceId,
  )
  const referencingLinks = run.document.control_links.filter(
    (link) => link.switch_id === command.deviceId || link.target_id === command.deviceId,
  )
  for (const wire of touchingWires) applyPrimitive(run, { type: 'removeWire', wireId: wire.id })
  for (const link of referencingLinks) {
    applyPrimitive(run, { type: 'removeControlLink', linkId: link.id })
  }
  applyPrimitive(run, command)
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
 * Pulls the relations disturbed by an edit to `seedWallIds` back into truth
 * (spec S1b/S3a): the neighbours a corner, T or shared surface binds to them
 * move to suit. The document stays the truth about where every wall is, so
 * nothing downstream needs a correction pass (`docs/WALL_NETWORK.md` §5).
 */
function applyConstraints(run: Run, seedWallIds: readonly string[]): void {
  const solution = solveConstraints(run.document.walls, run.document.joints, seedWallIds)
  for (const [wallId, wall] of solution.moved) {
    applyPrimitive(run, { type: 'updateWall', wallId, wall })
  }
}

function adoptInto(run: Run, touchedWallIds: readonly string[]): void {
  if (touchedWallIds.length === 0) return
  const touched = new Set(touchedWallIds)
  const known = new Set(run.document.joints.map((joint) => joint.id))
  const added = deriveJoints(run.document.walls).filter(
    (joint) => !known.has(joint.id) && wallIdsOf(joint).some((id) => touched.has(id)),
  )
  if (added.length > 0) applyPrimitive(run, { type: 'addJoints', joints: added })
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
