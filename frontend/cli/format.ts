import { catalogEntry } from '@/devices/catalog'
import type { BaseConflict } from '@/engine/baseCheck'
import { findClampedAttachments } from '@/engine/clampedAttachments'
import type { ClampedAttachment, ClampedTarget } from '@/engine/clampedAttachments'
import type { EditorCommand } from '@/engine/commands'
import type { DocumentIssue } from '@/schema/planDocumentSchema'
import type {
  Circuit,
  Device,
  Dimension,
  DimensionAnchor,
  Guide,
  Opening,
  PlanDocument,
  PlanValidation,
  Point,
  Wall,
} from '@/types/plan'
import { circuitsByDevice } from '@/utils/circuitMembership'
import { resolveDimensions, resolveWallNetwork, signedArea } from '@/utils/geometry'

import type { LoadedPlan } from './planStore'

const INDENT = '  '

/** A length in inches, trimmed to two decimals: `120"`, `4.5"`. */
export function inches(value: number): string {
  return `${Number(value.toFixed(2))}"`
}

function point(value: Point): string {
  return `(${Number(value.x.toFixed(2))}, ${Number(value.y.toFixed(2))})`
}

function section(title: string, lines: readonly string[]): string[] {
  return [`${title} (${lines.length})`, ...lines.map((line) => INDENT + line)]
}

/**
 * A closed wall's winding, and which face "left" is: `side` on devices and
 * `swing: 'in'` on doors both mean left of the drawing direction.
 */
function closedWinding(wall: Wall): string {
  return signedArea(wall.vertices) > 0
    ? 'closed clockwise (left = outside)'
    : 'closed counter-clockwise (left = inside)'
}

function wallLine(wall: Wall): string {
  const shape = wall.closed ? closedWinding(wall) : 'open'
  const colour = wall.color ? ` ${wall.color}` : ''
  return `${wall.id}  ${inches(wall.thickness_in)} ${wall.reference} ${shape}${colour}  ${wall.vertices.map(point).join(' -> ')}`
}

function openingLine(opening: Opening): string {
  return `${opening.id}  ${opening.kind} ${inches(opening.width_in)} on ${opening.wall_id} segment ${opening.segment_index} at ${inches(opening.t)}`
}

function devicePlace(device: Device): string {
  if (device.attachment) {
    const { wall_id, segment_index, t, side } = device.attachment
    return `on ${wall_id} segment ${segment_index} at ${inches(t)} ${side}`
  }
  return device.position ? `at ${point(device.position)}` : 'unplaced'
}

function deviceLine(device: Device, membership: ReadonlyMap<string, readonly Circuit[]>): string {
  const label = device.label ? ` "${device.label}"` : ''
  const circuits = (membership.get(device.id) ?? []).map((circuit) => circuit.name)
  const onCircuits = circuits.length > 0 ? `  circuits: ${circuits.join(', ')}` : ''
  return `${device.id}  ${catalogEntry(device.type).label}${label} ${devicePlace(device)}${onCircuits}`
}

function guideLine(guide: Guide): string {
  switch (guide.kind) {
    case 'surface':
      return `${guide.id}  surface of ${guide.wall_id} segment ${guide.segment_index} ${guide.side}, offset ${inches(guide.offset_in)}`
    case 'point':
      return `${guide.id}  point on ${guide.anchor.wall_id}`
    case 'free':
      return `${guide.id}  free through ${point(guide.origin)} at ${Number(guide.angle_deg.toFixed(2))} deg`
  }
}

/** What a dimension end follows (spec S8), as one phrase. */
function anchorPhrase(anchor: DimensionAnchor | null): string {
  if (!anchor) return 'free'
  switch (anchor.kind) {
    case 'vertex':
      return `on ${anchor.wall_id} vertex ${anchor.vertex_index}`
    case 'face_end':
      return `on ${anchor.wall_id} ${anchor.end} ${anchor.side} corner`
    case 'face_corner': {
      const bevel = anchor.bevel_end === 'departing' ? ' (departing)' : ''
      return `on ${anchor.wall_id} bend ${anchor.vertex_index} ${anchor.side} corner${bevel}`
    }
    case 'segment': {
      const face = anchor.side === null ? '' : ` ${anchor.side}`
      return `on ${anchor.wall_id} segment ${anchor.segment_index} at ${inches(anchor.t)}${face}`
    }
  }
}

/** A dimension with its ends where they are drawn now, and what each follows. */
function dimensionLine(dimension: Dimension): string {
  return `${dimension.id}  ${point(dimension.p1)} ${anchorPhrase(dimension.anchor1)} -> ${point(dimension.p2)} ${anchorPhrase(dimension.anchor2)}`
}

function circuitLine(circuit: Circuit, validation: PlanValidation, wireCount: number): string {
  const load = validation.circuits.find((entry) => entry.circuit_id === circuit.id)
  const amps = load?.amps == null ? '' : ` = ${Number(load.amps.toFixed(1))} A`
  const loadText = load ? `  load ${load.load_w} W${amps} (${load.status})` : ''
  return `${circuit.id}  "${circuit.name}" ${circuit.kind} ${circuit.breaker_a} A ${circuit.voltage_v} V ${circuit.color}  ${wireCount} wires${loadText}`
}

/**
 * The whole plan as text for a reader that cannot see the canvas: every
 * element with its full id, all lengths in inches.
 */
export function formatPlan(plan: LoadedPlan, validation: PlanValidation): string {
  const { document } = plan
  const membership = circuitsByDevice(validation, document.circuits)
  const revision = plan.revision === null ? '' : `, revision ${plan.revision}`
  const lines = [
    `Plan "${plan.name}" (${plan.id}${revision}, schema v${document.schema_version})`,
    'All lengths in inches.',
    ...section('Walls', document.walls.map(wallLine)),
    ...section(
      'Joints',
      document.joints.map((joint) => `${joint.id}  ${joint.kind}`),
    ),
    ...section('Openings', document.openings.map(openingLine)),
    ...section(
      'Stairs',
      document.stairs.map(
        (stairs) =>
          `${stairs.id}  ${stairs.direction} ${inches(stairs.width_in)} x ${inches(stairs.length_in)} from ${point(stairs.origin)} at ${stairs.rotation_deg} deg`,
      ),
    ),
    ...section(
      'Labels',
      document.labels.map(
        (label) =>
          `${label.id}  "${label.text}" at ${point(label.position)}${label.rotation_deg === 0 ? '' : ` rotated ${label.rotation_deg} deg`}`,
      ),
    ),
    ...section(
      'Dimensions',
      resolveDimensions(
        document.dimensions,
        document.walls,
        resolveWallNetwork(document.walls, document.joints),
      ).map(dimensionLine),
    ),
    ...section('Guides', document.guides.map(guideLine)),
    ...section(
      'Devices',
      document.devices.map((device) => deviceLine(device, membership)),
    ),
    ...section(
      'Circuits',
      document.circuits.map((circuit) =>
        circuitLine(
          circuit,
          validation,
          document.wires.filter((wire) => wire.circuit_id === circuit.id).length,
        ),
      ),
    ),
    ...section(
      'Wires',
      document.wires.map(
        (wire) =>
          `${wire.id}  ${wire.from_device_id} -> ${wire.to_device_id} on ${wire.circuit_id}`,
      ),
    ),
    ...section(
      'Control links',
      document.control_links.map(
        (link) => `${link.id}  ${link.switch_id} ${link.kind} ${link.target_id}`,
      ),
    ),
    `Underlay: ${document.underlay ? `${document.underlay.image_ref}${document.underlay.visible ? '' : ' (hidden)'}` : 'none'}`,
    formatValidationSummary(validation, document),
  ]
  return lines.join('\n')
}

/** The element a clamp finding is about, as its kind and id: `Door d1`, `Dimension m1 (end 2)`. */
function clampedElementPhrase(target: ClampedTarget, document: PlanDocument): string {
  switch (target.kind) {
    case 'opening': {
      const opening = document.openings.find((candidate) => candidate.id === target.id)
      return `${opening?.kind === 'window' ? 'Window' : 'Door'} ${target.id}`
    }
    case 'device': {
      const device = document.devices.find((candidate) => candidate.id === target.id)
      return `${device ? catalogEntry(device.type).label : 'Device'} ${target.id}`
    }
    case 'dimension':
      return `Dimension ${target.id} (end ${target.end})`
  }
}

/** An attachment its segment is too short for (spec §4.2), as one line. */
function clampFinding(clamped: ClampedAttachment, document: PlanDocument): string {
  const { target, segmentLengthIn } = clamped
  const element = clampedElementPhrase(target, document)
  const segment = `${clamped.wallId} segment ${clamped.segmentIndex}`
  if (clamped.problem === 'clamped') {
    return `${element} is drawn at ${inches(clamped.drawnT)} on ${segment}, not at its stored ${inches(clamped.storedT)}: the segment is ${inches(segmentLengthIn)} long.`
  }
  const opening =
    target.kind === 'opening'
      ? document.openings.find((candidate) => candidate.id === target.id)
      : undefined
  const width = opening ? `is ${inches(opening.width_in)} wide and ` : ''
  return `${element} ${width}does not fit ${segment}, which is ${inches(segmentLengthIn)} long.`
}

/**
 * The problems found in a plan, one line each: its circuit validation, then the
 * attachments a shortened wall clamps. Empty when there are none.
 */
export function validationFindings(validation: PlanValidation, document: PlanDocument): string[] {
  const names = new Map(document.circuits.map((circuit) => [circuit.id, circuit.name]))
  const findings: string[] = []
  if (!validation.has_source) findings.push('No source: the plan has no panel or feed.')
  for (const load of validation.circuits) {
    const name = names.get(load.circuit_id) ?? load.circuit_id
    if (load.status !== 'ok') {
      findings.push(
        `Circuit "${name}" load is ${load.status}: ${load.load_w} W on a ${load.breaker_a} A breaker.`,
      )
    }
    if (load.floating_device_ids.length > 0) {
      findings.push(
        `Circuit "${name}" has devices not connected to a source: ${load.floating_device_ids.join(', ')}.`,
      )
    }
  }
  if (validation.unassigned_device_ids.length > 0) {
    findings.push(`Devices on no circuit: ${validation.unassigned_device_ids.join(', ')}.`)
  }
  for (const [deviceId, circuitIds] of Object.entries(validation.multi_circuit_device_ids)) {
    const circuitNames = circuitIds.map((id) => names.get(id) ?? id)
    findings.push(`Device ${deviceId} is on several circuits: ${circuitNames.join(', ')}.`)
  }
  if (validation.dangling_wire_ids.length > 0) {
    findings.push(`Wires with a missing end: ${validation.dangling_wire_ids.join(', ')}.`)
  }
  for (const clamped of findClampedAttachments(document)) {
    findings.push(clampFinding(clamped, document))
  }
  return findings
}

function formatValidationSummary(validation: PlanValidation, document: PlanDocument): string {
  const count = validationFindings(validation, document).length
  return count === 0
    ? 'Validation: no findings.'
    : `Validation: ${count} findings (run \`plan validate\` for details).`
}

/** The issues a document read repaired or dropped, one line each. */
export function formatIssues(issues: readonly DocumentIssue[]): string[] {
  return issues.map((issue) => `${issue.path || '(document)'}: ${issue.message} [${issue.code}]`)
}

/** Each conflict with a batch's base, one line each: `device o1: edited since the base`. */
export function formatConflicts(conflicts: readonly BaseConflict[]): string[] {
  return conflicts.map((conflict) => {
    const what = conflict.id === null ? conflict.part : `${conflict.part} ${conflict.id}`
    return `${what}: ${conflict.change} since the base`
  })
}

/** The id an applied command acts on, for a one-line description. */
function commandTarget(command: EditorCommand): string {
  switch (command.type) {
    case 'addWall':
      return command.wall.id
    case 'addGuide':
      return command.guide.id
    case 'addOpening':
      return command.opening.id
    case 'addStairs':
      return command.stairs.id
    case 'addLabel':
      return command.label.id
    case 'addDimension':
      return command.dimension.id
    case 'addDevice':
      return command.device.id
    case 'addCircuit':
      return command.circuit.id
    case 'addWire':
      return command.wire.id
    case 'addControlLink':
      return command.link.id
    case 'addJoints':
      return command.joints.map((joint) => joint.id).join(', ')
    case 'removeJoints':
      return command.jointIds.join(', ')
    case 'updateWall':
    case 'removeWall':
      return command.wallId
    case 'updateGuide':
    case 'removeGuide':
      return command.guideId
    case 'updateOpening':
    case 'removeOpening':
      return command.openingId
    case 'updateStairs':
    case 'removeStairs':
      return command.stairsId
    case 'updateLabel':
    case 'removeLabel':
      return command.labelId
    case 'updateDimension':
    case 'removeDimension':
      return command.dimensionId
    case 'updateDevice':
    case 'removeDevice':
      return command.deviceId
    case 'updateCircuit':
    case 'removeCircuit':
      return command.circuitId
    case 'updateWire':
    case 'removeWire':
      return command.wireId
    case 'removeControlLink':
      return command.linkId
    case 'setPresetList':
      return command.name
    case 'setDeviceDefaultLoad':
      return `${command.deviceType} ${command.loadW === null ? '(catalog default)' : `${command.loadW} W`}`
    default:
      return ''
  }
}

/** One line per applied primitive command: its type and the id it acts on. */
export function formatApplied(commands: readonly EditorCommand[]): string[] {
  return commands.map((command) => {
    const target = commandTarget(command)
    return target === '' ? command.type : `${command.type} ${target}`
  })
}

/** `count noun`, with the noun plural unless the count is one: `1 step`, `3 steps`. */
export function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

const SHELL_SAFE = /^[\w@%+=:,./\\-]+$/

/**
 * An argument as it must be typed in a shell: double-quoted when it holds
 * spaces or symbols. Backslashes stay single, so a Windows path reads the same
 * in bash (where `\U` inside double quotes is literal) and in PowerShell.
 */
export function shellArgument(value: string): string {
  return SHELL_SAFE.test(value) ? value : `"${value.replace(/(["$`])/g, '\\$1')}"`
}
