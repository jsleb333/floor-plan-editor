import type {
  Circuit,
  ControlLink,
  Device,
  DeviceType,
  Dimension,
  Guide,
  Joint,
  Label,
  Opening,
  PlanDocument,
  Stairs,
  Underlay,
  Viewport,
  Wall,
  Wire,
} from '@/types/plan'
import { wallIdsOf } from '@/utils/geometry'
import type { PresetListName } from '@/utils/presetLists'

/**
 * What deleting devices does with their wires (spec W5): `delete` removes them,
 * `reconnect` bridges each circuit around the devices (`planWireBridges`).
 * Control links to the devices are removed either way.
 */
export type DeviceWireDisposition = 'delete' | 'reconnect'

/** The wire choice of a command that deletes devices, itself or by cascade. */
export interface DeviceWireOptions {
  /** `delete` when absent. */
  wires?: DeviceWireDisposition
  /**
   * Ids for the bridge wires of `reconnect`, used in order; as many as there
   * are wires touching a deleted device is always enough.
   */
  bridgeWireIds?: string[]
}

/**
 * Where `splitWall` cuts a wall (spec S3): at one of its vertices, or `t`
 * inches along a segment's reference line from its start, which inserts a
 * vertex there. A `t` at either end of the segment is that end's vertex.
 */
export type WallSplitPoint = { vertex_index: number } | { segment_index: number; t: number }

/** The only way to change the plan document; grows one variant per mutating action. */
export type EditorCommand =
  | { type: 'setViewport'; viewport: Viewport }
  | { type: 'setActiveTool'; toolId: string }
  | { type: 'setActiveMode'; modeId: string }
  | { type: 'setThicknessPresets'; presetsIn: number[] }
  | { type: 'setDisplayPrecision'; precisionIn: number | null }
  | { type: 'setPresetList'; name: PresetListName; valuesIn: number[] }
  /**
   * Sets the plan's default load for a device type in watts; `null` returns it
   * to the catalog default (spec §5.9 tier 2). The plan engine
   * (`planSetDeviceDefaultLoad`) keeps the load of every device already placed.
   */
  | { type: 'setDeviceDefaultLoad'; deviceType: DeviceType; loadW: number | null }
  /**
   * Gives the placed devices of a type its default load (spec §5.9 tier 2,
   * "apply to existing"): those drawing `fromLoadW`, or all of them when it is
   * absent. Expanded by the plan engine (`planApplyDeviceDefaultLoad`).
   */
  | { type: 'applyDeviceDefaultLoad'; deviceType: DeviceType; fromLoadW?: number }
  | { type: 'addWall'; wall: Wall; joints?: Joint[]; index?: number }
  /** `positions` gives each joint's place in the resulting list, ascending; the end without it. */
  | { type: 'addJoints'; joints: Joint[]; positions?: number[] }
  | { type: 'removeJoints'; jointIds: string[] }
  | { type: 'updateWall'; wallId: string; wall: Wall }
  /**
   * Replaces several walls at once, as moving them together does (spec S3): each
   * ends up exactly as given, whatever their order, and the walls joined to them
   * follow once. Expanded by the plan engine into one `updateWall` per wall.
   */
  | { type: 'updateWalls'; walls: Wall[] }
  /** Takes the wall's openings and attached devices along; the options are for those devices' wires. */
  | ({ type: 'removeWall'; wallId: string } & DeviceWireOptions)
  /**
   * Breaks a wall in two at `at` (spec S3); the second piece gets `newWallId`.
   * A closed wall opens there instead and keeps its id. Expanded by the plan
   * engine (`planSplitWall`); refused, applying nothing, when the cut would move
   * anything that is drawn.
   */
  | { type: 'splitWall'; wallId: string; at: WallSplitPoint; newWallId: string }
  /**
   * Merges `otherWallId` into `wallId`, which keeps its id, colour and other
   * properties (spec S3). Expanded by the plan engine (`planJoinWalls`);
   * refused, applying nothing, unless the two walls meet end to end and agree
   * on thickness and reference side.
   */
  | { type: 'joinWalls'; wallId: string; otherWallId: string }
  | { type: 'addGuide'; guide: Guide; index?: number }
  | { type: 'updateGuide'; guideId: string; guide: Guide }
  | { type: 'removeGuide'; guideId: string }
  | { type: 'addOpening'; opening: Opening; index?: number }
  | { type: 'updateOpening'; openingId: string; opening: Opening }
  | { type: 'removeOpening'; openingId: string }
  | { type: 'addStairs'; stairs: Stairs; index?: number }
  | { type: 'updateStairs'; stairsId: string; stairs: Stairs }
  | { type: 'removeStairs'; stairsId: string }
  | { type: 'addLabel'; label: Label; index?: number }
  | { type: 'updateLabel'; labelId: string; label: Label }
  | { type: 'removeLabel'; labelId: string }
  | { type: 'addDimension'; dimension: Dimension; index?: number }
  | { type: 'updateDimension'; dimensionId: string; dimension: Dimension }
  | { type: 'removeDimension'; dimensionId: string }
  | { type: 'addDevice'; device: Device; index?: number }
  | { type: 'updateDevice'; deviceId: string; device: Device }
  | ({ type: 'removeDevice'; deviceId: string } & DeviceWireOptions)
  | { type: 'addCircuit'; circuit: Circuit; index?: number }
  | { type: 'updateCircuit'; circuitId: string; circuit: Circuit }
  | { type: 'removeCircuit'; circuitId: string }
  | { type: 'addWire'; wire: Wire; index?: number }
  | { type: 'updateWire'; wireId: string; wire: Wire }
  | { type: 'removeWire'; wireId: string }
  | { type: 'addControlLink'; link: ControlLink; index?: number }
  | { type: 'removeControlLink'; linkId: string }
  | { type: 'setUnderlay'; underlay: Underlay | null }

function insertAt<T>(items: readonly T[], item: T, index: number | undefined): T[] {
  const next = [...items]
  next.splice(index ?? next.length, 0, item)
  return next
}

function replaceById<T extends { id: string }>(items: readonly T[], id: string, item: T): T[] {
  return items.map((existing) => (existing.id === id ? item : existing))
}

function removeById<T extends { id: string }>(items: readonly T[], id: string): T[] {
  return items.filter((existing) => existing.id !== id)
}

/**
 * Applies one command exactly as written: no cascade, no constraint step. Edits
 * that must keep the plan consistent go through `executeCommand` in
 * `planEngine.ts`; this is the primitive it, undo and redo are built on.
 */
export function applyCommand(document: PlanDocument, command: EditorCommand): PlanDocument {
  switch (command.type) {
    case 'setViewport':
      return {
        ...document,
        viewport: {
          center: { ...command.viewport.center },
          zoom: command.viewport.zoom,
        },
      }
    case 'setActiveTool':
      return { ...document, active_tool: command.toolId }
    case 'setActiveMode':
      return { ...document, active_mode: command.modeId }
    case 'setThicknessPresets':
      return { ...document, thickness_presets_in: [...command.presetsIn] }
    case 'setDisplayPrecision':
      return { ...document, display_precision_in: command.precisionIn }
    case 'setPresetList':
      return {
        ...document,
        preset_lists: { ...document.preset_lists, [command.name]: [...command.valuesIn] },
      }
    case 'setDeviceDefaultLoad': {
      const defaults = new Map(Object.entries(document.catalog_defaults))
      if (command.loadW === null) defaults.delete(command.deviceType)
      else defaults.set(command.deviceType, command.loadW)
      return { ...document, catalog_defaults: Object.fromEntries(defaults) }
    }
    case 'addWall':
      return {
        ...document,
        walls: insertAt(document.walls, command.wall, command.index),
        joints: [...document.joints, ...(command.joints ?? [])],
      }
    case 'updateWall':
      return { ...document, walls: replaceById(document.walls, command.wallId, command.wall) }
    case 'addJoints':
      return {
        ...document,
        joints: command.joints.reduce(
          (joints, joint, index) => insertAt(joints, joint, command.positions?.[index]),
          document.joints,
        ),
      }
    case 'removeJoints': {
      const dropped = new Set(command.jointIds)
      return { ...document, joints: document.joints.filter((joint) => !dropped.has(joint.id)) }
    }
    case 'removeWall':
      // A joint naming a wall that is gone would resolve to nothing; dropping
      // them here keeps the graph a true description of the document.
      return {
        ...document,
        walls: removeById(document.walls, command.wallId),
        joints: document.joints.filter((joint) => !wallIdsOf(joint).includes(command.wallId)),
      }
    case 'updateWalls':
    case 'splitWall':
    case 'joinWalls':
    case 'applyDeviceDefaultLoad':
      // Compound edits with no primitive reading: only `executeCommand`
      // expands them, into the primitive commands that history records.
      return document
    case 'addGuide':
      return { ...document, guides: insertAt(document.guides, command.guide, command.index) }
    case 'updateGuide':
      return { ...document, guides: replaceById(document.guides, command.guideId, command.guide) }
    case 'removeGuide':
      return { ...document, guides: removeById(document.guides, command.guideId) }
    case 'addOpening':
      return { ...document, openings: insertAt(document.openings, command.opening, command.index) }
    case 'updateOpening':
      return {
        ...document,
        openings: replaceById(document.openings, command.openingId, command.opening),
      }
    case 'removeOpening':
      return { ...document, openings: removeById(document.openings, command.openingId) }
    case 'addStairs':
      return { ...document, stairs: insertAt(document.stairs, command.stairs, command.index) }
    case 'updateStairs':
      return { ...document, stairs: replaceById(document.stairs, command.stairsId, command.stairs) }
    case 'removeStairs':
      return { ...document, stairs: removeById(document.stairs, command.stairsId) }
    case 'addLabel':
      return { ...document, labels: insertAt(document.labels, command.label, command.index) }
    case 'updateLabel':
      return { ...document, labels: replaceById(document.labels, command.labelId, command.label) }
    case 'removeLabel':
      return { ...document, labels: removeById(document.labels, command.labelId) }
    case 'addDimension':
      return {
        ...document,
        dimensions: insertAt(document.dimensions, command.dimension, command.index),
      }
    case 'updateDimension':
      return {
        ...document,
        dimensions: replaceById(document.dimensions, command.dimensionId, command.dimension),
      }
    case 'removeDimension':
      return { ...document, dimensions: removeById(document.dimensions, command.dimensionId) }
    case 'addDevice':
      return { ...document, devices: insertAt(document.devices, command.device, command.index) }
    case 'updateDevice':
      return {
        ...document,
        devices: replaceById(document.devices, command.deviceId, command.device),
      }
    case 'removeDevice':
      return { ...document, devices: removeById(document.devices, command.deviceId) }
    case 'addCircuit':
      return { ...document, circuits: insertAt(document.circuits, command.circuit, command.index) }
    case 'updateCircuit':
      return {
        ...document,
        circuits: replaceById(document.circuits, command.circuitId, command.circuit),
      }
    case 'removeCircuit':
      return { ...document, circuits: removeById(document.circuits, command.circuitId) }
    case 'addWire':
      return { ...document, wires: insertAt(document.wires, command.wire, command.index) }
    case 'updateWire':
      return { ...document, wires: replaceById(document.wires, command.wireId, command.wire) }
    case 'removeWire':
      return { ...document, wires: removeById(document.wires, command.wireId) }
    case 'addControlLink':
      return {
        ...document,
        control_links: insertAt(document.control_links, command.link, command.index),
      }
    case 'removeControlLink':
      return {
        ...document,
        control_links: removeById(document.control_links, command.linkId),
      }
    case 'setUnderlay':
      return { ...document, underlay: command.underlay }
  }
}

/**
 * Inverse of `command` against the document it is ABOUT to be applied to.
 * `null` marks a valid but non-undoable command (viewport, active mode/tool
 * and most plan-settings changes save but never enter the history, spec
 * E3/P4/§5.9; a default load does, since it can rewrite devices);
 * `undefined` marks a no-op whose target is missing, which the caller must
 * skip entirely.
 */
export function invertCommand(
  document: PlanDocument,
  command: EditorCommand,
): EditorCommand | null | undefined {
  switch (command.type) {
    case 'setViewport':
      return null
    case 'setActiveTool':
      return null
    case 'setActiveMode':
      return null
    case 'setThicknessPresets':
      return null
    case 'setDisplayPrecision':
      return null
    case 'setPresetList':
      return null
    case 'setDeviceDefaultLoad':
      return {
        type: 'setDeviceDefaultLoad',
        deviceType: command.deviceType,
        loadW: document.catalog_defaults[command.deviceType] ?? null,
      }
    case 'addWall':
      return { type: 'removeWall', wallId: command.wall.id }
    case 'addJoints':
      return { type: 'removeJoints', jointIds: command.joints.map((joint) => joint.id) }
    case 'removeJoints': {
      const dropped = new Set(command.jointIds)
      const removed = [...document.joints.entries()].filter(([, joint]) => dropped.has(joint.id))
      return {
        type: 'addJoints',
        joints: removed.map(([, joint]) => joint),
        positions: removed.map(([position]) => position),
      }
    }
    case 'updateWall': {
      const previous = document.walls.find((wall) => wall.id === command.wallId)
      if (!previous) return undefined
      return { type: 'updateWall', wallId: command.wallId, wall: previous }
    }
    case 'removeWall': {
      const index = document.walls.findIndex((wall) => wall.id === command.wallId)
      if (index === -1) return undefined
      return {
        type: 'addWall',
        wall: document.walls[index],
        joints: document.joints.filter((joint) => wallIdsOf(joint).includes(command.wallId)),
        index,
      }
    }
    case 'updateWalls':
    case 'splitWall':
    case 'joinWalls':
    case 'applyDeviceDefaultLoad':
      // Never applied as primitives (see `applyCommand`), so there is nothing to undo.
      return undefined
    case 'addGuide':
      return { type: 'removeGuide', guideId: command.guide.id }
    case 'updateGuide': {
      const previous = document.guides.find((guide) => guide.id === command.guideId)
      if (!previous) return undefined
      return { type: 'updateGuide', guideId: command.guideId, guide: previous }
    }
    case 'removeGuide': {
      const index = document.guides.findIndex((guide) => guide.id === command.guideId)
      if (index === -1) return undefined
      return { type: 'addGuide', guide: document.guides[index], index }
    }
    case 'addOpening':
      return { type: 'removeOpening', openingId: command.opening.id }
    case 'updateOpening': {
      const previous = document.openings.find((opening) => opening.id === command.openingId)
      if (!previous) return undefined
      return { type: 'updateOpening', openingId: command.openingId, opening: previous }
    }
    case 'removeOpening': {
      const index = document.openings.findIndex((opening) => opening.id === command.openingId)
      if (index === -1) return undefined
      return { type: 'addOpening', opening: document.openings[index], index }
    }
    case 'addStairs':
      return { type: 'removeStairs', stairsId: command.stairs.id }
    case 'updateStairs': {
      const previous = document.stairs.find((stairs) => stairs.id === command.stairsId)
      if (!previous) return undefined
      return { type: 'updateStairs', stairsId: command.stairsId, stairs: previous }
    }
    case 'removeStairs': {
      const index = document.stairs.findIndex((stairs) => stairs.id === command.stairsId)
      if (index === -1) return undefined
      return { type: 'addStairs', stairs: document.stairs[index], index }
    }
    case 'addLabel':
      return { type: 'removeLabel', labelId: command.label.id }
    case 'updateLabel': {
      const previous = document.labels.find((label) => label.id === command.labelId)
      if (!previous) return undefined
      return { type: 'updateLabel', labelId: command.labelId, label: previous }
    }
    case 'removeLabel': {
      const index = document.labels.findIndex((label) => label.id === command.labelId)
      if (index === -1) return undefined
      return { type: 'addLabel', label: document.labels[index], index }
    }
    case 'addDimension':
      return { type: 'removeDimension', dimensionId: command.dimension.id }
    case 'updateDimension': {
      const previous = document.dimensions.find((dimension) => dimension.id === command.dimensionId)
      if (!previous) return undefined
      return { type: 'updateDimension', dimensionId: command.dimensionId, dimension: previous }
    }
    case 'removeDimension': {
      const index = document.dimensions.findIndex(
        (dimension) => dimension.id === command.dimensionId,
      )
      if (index === -1) return undefined
      return { type: 'addDimension', dimension: document.dimensions[index], index }
    }
    case 'addDevice':
      return { type: 'removeDevice', deviceId: command.device.id }
    case 'updateDevice': {
      const previous = document.devices.find((device) => device.id === command.deviceId)
      if (!previous) return undefined
      return { type: 'updateDevice', deviceId: command.deviceId, device: previous }
    }
    case 'removeDevice': {
      const index = document.devices.findIndex((device) => device.id === command.deviceId)
      if (index === -1) return undefined
      return { type: 'addDevice', device: document.devices[index], index }
    }
    case 'addCircuit':
      return { type: 'removeCircuit', circuitId: command.circuit.id }
    case 'updateCircuit': {
      const previous = document.circuits.find((circuit) => circuit.id === command.circuitId)
      if (!previous) return undefined
      return { type: 'updateCircuit', circuitId: command.circuitId, circuit: previous }
    }
    case 'removeCircuit': {
      const index = document.circuits.findIndex((circuit) => circuit.id === command.circuitId)
      if (index === -1) return undefined
      return { type: 'addCircuit', circuit: document.circuits[index], index }
    }
    case 'addWire':
      return { type: 'removeWire', wireId: command.wire.id }
    case 'updateWire': {
      const previous = document.wires.find((wire) => wire.id === command.wireId)
      if (!previous) return undefined
      return { type: 'updateWire', wireId: command.wireId, wire: previous }
    }
    case 'removeWire': {
      const index = document.wires.findIndex((wire) => wire.id === command.wireId)
      if (index === -1) return undefined
      return { type: 'addWire', wire: document.wires[index], index }
    }
    case 'addControlLink':
      return { type: 'removeControlLink', linkId: command.link.id }
    case 'removeControlLink': {
      const index = document.control_links.findIndex((link) => link.id === command.linkId)
      if (index === -1) return undefined
      return { type: 'addControlLink', link: document.control_links[index], index }
    }
    case 'setUnderlay':
      return { type: 'setUnderlay', underlay: document.underlay }
  }
}
