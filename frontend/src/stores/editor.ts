import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'

import { findClampedAttachments } from '@/engine/clampedAttachments'
import type { ClampedAttachment } from '@/engine/clampedAttachments'
import { applyCommand } from '@/engine/commands'
import type { DeviceWireDisposition, DeviceWireOptions, EditorCommand } from '@/engine/commands'
import { copyDevice } from '@/engine/deviceCopy'
import { devicesRemovedWith, wiresTouching } from '@/engine/deviceRemoval'
import { beginGesture, executeCommand, settleRelations, wallsTouchedBy } from '@/engine/planEngine'
import type { EditGesture, EngineResult } from '@/engine/planEngine'
import { getPlan, getPlanRevision, savePlanDocument, updatePlanMetadata } from '@/persistence/plans'
import { ApiError } from '@/persistence/ports'
import type { PlanMetadataPatch } from '@/persistence/plans'
import { healJoints } from '@/schema/jointHealing'
import { usePreferencesStore } from '@/stores/preferences'
import type {
  Device,
  Dimension,
  Guide,
  Label,
  Opening,
  Plan,
  PlanDocument,
  Stairs,
  Underlay,
  Wall,
  Wire,
} from '@/types/plan'
import { pickNextCircuitColor } from '@/utils/circuits'
import {
  resolveDimensions,
  resolveGuideLines,
  resolveWallNetwork,
  wallSegmentSpan,
} from '@/utils/geometry'
import type { GuideLine, ResolvedNetwork } from '@/utils/geometry'

const AUTOSAVE_DEBOUNCE_MS = 2000
const HTTP_CONFLICT = 409
/** Practical undo history depth (spec E3: >= 100 steps). */
const HISTORY_LIMIT = 100

export type SaveState = 'idle' | 'saving' | 'saved' | 'error'

/**
 * A save of the open plan that this editor did not make (the plan CLI, another
 * tab): `none`; `reloaded`, already shown because nothing here was unsaved; or
 * `conflict`, held because showing it would drop edits made here, which stay
 * unsaved until the user picks a version with `resolveOutsideChange`.
 */
export type OutsideChange = 'none' | 'reloaded' | 'conflict'

/** Which version wins an outside-change conflict: the one saved elsewhere, or this one. */
export type OutsideChangeChoice = 'load' | 'keep'

/** Distance in inches a pasted/duplicated device is offset from its source (spec D3). */
export const PASTE_OFFSET_IN = 12

/** Kinds of selectable elements (spec E2). */
export type ElementKind =
  'wall' | 'opening' | 'stairs' | 'label' | 'dimension' | 'device' | 'wire' | 'guide' | 'underlay'

/** Selection id of the (single) underlay — the document holds at most one. */
export const UNDERLAY_ELEMENT_ID = 'underlay'

/** A reference to one selectable element on the canvas (spec E2). */
export interface ElementRef {
  kind: ElementKind
  id: string
}

/** How `select` combines new refs with the current selection. */
export type SelectionMode = 'replace' | 'add' | 'toggle'

/** Stable map key for a selection entry. */
export function selectionKeyOf(elementRef: ElementRef): string {
  return `${elementRef.kind}:${elementRef.id}`
}

/** One undo step: the forward commands and their inverses, in application order. */
interface HistoryEntry {
  commands: EditorCommand[]
  inverses: EditorCommand[]
}

/**
 * Coalescing key for update commands inside a transaction: repeated updates of
 * the same element during a drag collapse to the latest one.
 */
function updateKeyOf(command: EditorCommand): string | null {
  switch (command.type) {
    case 'updateWall':
      return `wall:${command.wallId}`
    case 'updateGuide':
      return `guide:${command.guideId}`
    case 'updateOpening':
      return `opening:${command.openingId}`
    case 'updateStairs':
      return `stairs:${command.stairsId}`
    case 'updateLabel':
      return `label:${command.labelId}`
    case 'updateDimension':
      return `dimension:${command.dimensionId}`
    case 'updateDevice':
      return `device:${command.deviceId}`
    case 'updateCircuit':
      return `circuit:${command.circuitId}`
    case 'updateWire':
      return `wire:${command.wireId}`
    case 'setUnderlay':
      return 'underlay'
    default:
      return null
  }
}

/** Whether two versions of an element hold the very same field values. */
function sameFields<T extends object>(a: T, b: T): boolean {
  const keys = Object.keys(a) as (keyof T)[]
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}

/** Whether an update leaves its wall or wire as `inverse` would: it followed a drag and came back. */
function changesNothing(command: EditorCommand, inverse: EditorCommand): boolean {
  if (command.type === 'updateWall' && inverse.type === 'updateWall') {
    return sameFields(command.wall, inverse.wall)
  }
  if (command.type === 'updateWire' && inverse.type === 'updateWire') {
    return sameFields(command.wire, inverse.wire)
  }
  return false
}

/** `entry` without the updates that ended where they started. */
function withoutReturned(entry: HistoryEntry): HistoryEntry {
  const kept = entry.commands
    .map((_, index) => index)
    .filter((index) => !changesNothing(entry.commands[index], entry.inverses[index]))
  return {
    commands: kept.map((index) => entry.commands[index]),
    inverses: kept.map((index) => entry.inverses[index]),
  }
}

/**
 * Editor session state: the open plan, its document, the undo/redo history,
 * the element selection and the autosave loop.
 *
 * All document changes go through `mutate(command)`; every mutation computes
 * its inverse at apply time and lands on the undo stack (viewport changes are
 * applied and saved but excluded). `beginTransaction`/`commitTransaction`
 * coalesce a drag's mutations into one undo step; `abortTransaction` reverts
 * them. Every mutation — including undo/redo — schedules a debounced PUT of
 * the full document with the current revision (optimistic concurrency). A 409
 * conflict reloads the server's version and surfaces an error state.
 */
export const useEditorStore = defineStore('editor', () => {
  const preferences = usePreferencesStore()
  const plan = shallowRef<Plan | null>(null)
  // REQUIREMENTS §10.1 reactivity discipline: the document grows to thousands of
  // geometry nodes in later milestones, and deep-proxying every point would wreck
  // the 60 fps interaction target. So the document lives in a shallowRef, is only
  // ever swapped wholesale by mutate(), and documentVersion is bumped explicitly
  // as the one cheap signal consumers can watch.
  const document = shallowRef<PlanDocument | null>(null)
  const documentVersion = ref(0)
  const revision = ref(0)
  const saveState = ref<SaveState>('idle')
  const saveError = ref<string | null>(null)
  const outsideChange = ref<OutsideChange>('none')
  const canUndo = ref(false)
  const canRedo = ref(false)
  const selection = shallowRef<ReadonlyMap<string, ElementRef>>(new Map())
  // Session-level device clipboard (spec D3); not persisted.
  const deviceClipboard = shallowRef<Device[]>([])
  // The circuit new wires are created on and the Circuits panel row highlights
  // (spec W1/C5); session-level, never persisted.
  const activeCircuitId = ref<string | null>(null)
  // The isolated circuit: its wires and connected devices render full colour,
  // everything else dims (spec C5). `null` = no isolation.
  const isolatedCircuitId = ref<string | null>(null)

  let undoStack: HistoryEntry[] = []
  let redoStack: HistoryEntry[] = []
  let transaction: HistoryEntry | null = null
  // The plan engine's view of the open transaction, `null` when none is open:
  // where the gesture started, which wire shapes (spec W3) and wall relations
  // (spec S3) are judged against.
  let gesture: EditGesture | null = null
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let saving = false
  let dirtyDuringSave = false
  // Saves of this editor's own in flight (document or metadata): until their
  // response lands, the stored revision runs ahead of `revision` for a reason
  // that is not an outside change.
  let ownWritesInFlight = 0
  let checkingOutside = false

  function selectedIdsOfKind(kind: ElementKind): ReadonlySet<string> {
    const ids = new Set<string>()
    for (const entry of selection.value.values()) {
      if (entry.kind === kind) ids.add(entry.id)
    }
    return ids
  }

  /**
   * The resolved wall network (`docs/WALL_NETWORK.md`): the one derived geometry
   * the renderer, snapping, export and hit-testing all read, memoized on
   * `documentVersion` so a document change resolves it once for everybody.
   */
  const wallNetwork = computed<ResolvedNetwork>(() => {
    void documentVersion.value
    return resolveWallNetwork(document.value?.walls ?? [], document.value?.joints ?? [])
  })

  /**
   * Every guide resolved to its world line (spec S9), memoized on
   * `documentVersion` like `wallNetwork` — the one place the renderer, the tape
   * measure tool and the snap engine read guide geometry from.
   */
  const guideLines = computed<GuideLine[]>(() => {
    void documentVersion.value
    return resolveGuideLines(
      document.value?.guides ?? [],
      document.value?.walls ?? [],
      wallNetwork.value,
    )
  })

  /**
   * Every dimension with its anchored ends resolved to where their walls put
   * them now (spec S8), memoized on `documentVersion` like `guideLines`: what
   * the canvas draws, hit-tests and the Inspector shows.
   */
  const resolvedDimensions = computed<Dimension[]>(() => {
    void documentVersion.value
    return resolveDimensions(
      document.value?.dimensions ?? [],
      document.value?.walls ?? [],
      wallNetwork.value,
    )
  })

  // Structural sharing keeps a collection's identity until it is edited, so the
  // findings below are not recomputed by a pan or zoom, which also replaces the
  // document on every frame.
  const hostWalls = computed(() => document.value?.walls ?? [])
  const hostedOpenings = computed(() => document.value?.openings ?? [])
  const hostedDevices = computed(() => document.value?.devices ?? [])
  const hostedDimensions = computed(() => document.value?.dimensions ?? [])

  /** The attachments a too-short segment keeps from their stored position (spec §4.2). */
  const clampedAttachments = computed<ClampedAttachment[]>(() =>
    findClampedAttachments({
      walls: hostWalls.value,
      openings: hostedOpenings.value,
      devices: hostedDevices.value,
      dimensions: hostedDimensions.value,
    }),
  )

  const selectedWallIds = computed<ReadonlySet<string>>(() => selectedIdsOfKind('wall'))
  const selectedOpeningIds = computed<ReadonlySet<string>>(() => selectedIdsOfKind('opening'))
  const selectedStairsIds = computed<ReadonlySet<string>>(() => selectedIdsOfKind('stairs'))
  const selectedLabelIds = computed<ReadonlySet<string>>(() => selectedIdsOfKind('label'))
  const selectedDimensionIds = computed<ReadonlySet<string>>(() => selectedIdsOfKind('dimension'))
  const selectedDeviceIds = computed<ReadonlySet<string>>(() => selectedIdsOfKind('device'))
  const selectedWireIds = computed<ReadonlySet<string>>(() => selectedIdsOfKind('wire'))
  const selectedGuideIds = computed<ReadonlySet<string>>(() => selectedIdsOfKind('guide'))

  function selectedOfCollection<T extends { id: string }>(
    items: readonly T[] | undefined,
    ids: ReadonlySet<string>,
  ): T[] {
    return (items ?? []).filter((item) => ids.has(item.id))
  }

  const selectedWalls = computed<Wall[]>(() => {
    void documentVersion.value
    return selectedOfCollection(document.value?.walls, selectedWallIds.value)
  })

  const selectedOpenings = computed<Opening[]>(() => {
    void documentVersion.value
    return selectedOfCollection(document.value?.openings, selectedOpeningIds.value)
  })

  const selectedStairs = computed<Stairs[]>(() => {
    void documentVersion.value
    return selectedOfCollection(document.value?.stairs, selectedStairsIds.value)
  })

  const selectedLabels = computed<Label[]>(() => {
    void documentVersion.value
    return selectedOfCollection(document.value?.labels, selectedLabelIds.value)
  })

  const selectedDimensions = computed<Dimension[]>(() =>
    selectedOfCollection(resolvedDimensions.value, selectedDimensionIds.value),
  )

  const selectedDevices = computed<Device[]>(() => {
    void documentVersion.value
    return selectedOfCollection(document.value?.devices, selectedDeviceIds.value)
  })

  const selectedWires = computed<Wire[]>(() => {
    void documentVersion.value
    return selectedOfCollection(document.value?.wires, selectedWireIds.value)
  })

  const selectedGuides = computed<Guide[]>(() => {
    void documentVersion.value
    return selectedOfCollection(document.value?.guides, selectedGuideIds.value)
  })

  const selectedUnderlay = computed<Underlay | null>(() => {
    void documentVersion.value
    const key = selectionKeyOf({ kind: 'underlay', id: UNDERLAY_ELEMENT_ID })
    return selection.value.has(key) ? (document.value?.underlay ?? null) : null
  })

  /**
   * Effective display precision in inches (spec §5.9 tier 2): the plan's
   * `display_precision_in` override when set, else the app-wide preference. The
   * one reactive source every feet-inches label in the editor formats against.
   */
  const displayPrecisionIn = computed<number>(
    () => document.value?.display_precision_in ?? preferences.displayPrecisionIn,
  )

  function adoptPlan(loaded: Plan): void {
    plan.value = loaded
    document.value = healJoints(loaded.document)
    documentVersion.value += 1
    revision.value = loaded.revision
    undoStack = []
    redoStack = []
    transaction = null
    gesture = null
    syncHistoryFlags()
    selection.value = new Map()
    activeCircuitId.value = loaded.document.circuits?.[0]?.id ?? null
    isolatedCircuitId.value = null
  }

  /** The next distinguishable circuit colour, skipping ones already in use (spec C2). */
  function nextCircuitColor(): string {
    const circuits = document.value?.circuits ?? []
    return pickNextCircuitColor(
      circuits.map((circuit) => circuit.color),
      circuits.length,
    )
  }

  /** Sets the circuit new wires attach to and the Circuits panel highlights (spec W1/C5). */
  function setActiveCircuit(circuitId: string | null): void {
    activeCircuitId.value = circuitId
  }

  /**
   * Toggles isolation of a circuit (spec C5): isolating a circuit also makes it
   * active; re-isolating the isolated one clears isolation but keeps it active.
   */
  function toggleIsolatedCircuit(circuitId: string): void {
    if (isolatedCircuitId.value === circuitId) {
      isolatedCircuitId.value = null
    } else {
      isolatedCircuitId.value = circuitId
    }
    activeCircuitId.value = circuitId
  }

  function clearIsolation(): void {
    isolatedCircuitId.value = null
  }

  async function loadPlan(id: string): Promise<Plan> {
    const loaded = await getPlan(id)
    adoptPlan(loaded)
    saveState.value = 'idle'
    saveError.value = null
    outsideChange.value = 'none'
    dirtyDuringSave = false
    cancelScheduledSave()
    return loaded
  }

  function cancelScheduledSave(): void {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
  }

  /** Whether the document holds edits the store has not saved yet. */
  function hasUnsavedEdits(): boolean {
    return saveTimer !== null || dirtyDuringSave || transaction !== null
  }

  /**
   * Looks for a save of the open plan that this editor did not make, and shows
   * it if nothing here is unsaved (`outsideChange` becomes `reloaded`). With
   * unsaved edits it replaces nothing: autosave stops and `outsideChange`
   * becomes `conflict` until the user resolves it. Polled by the editor page.
   *
   * Revisions only grow, so a revision at or below this editor's is its own
   * save, or a reading that crossed it, and is ignored.
   */
  async function checkForOutsideChange(): Promise<void> {
    const id = plan.value?.id
    if (id === undefined || checkingOutside || outsideChange.value === 'conflict') return
    checkingOutside = true
    try {
      if (ownWritesInFlight > 0) return
      const latest = await getPlanRevision(id)
      if (plan.value?.id !== id || ownWritesInFlight > 0 || latest <= revision.value) return
      if (hasUnsavedEdits()) {
        holdForOutsideChange()
        return
      }
      const fresh = await getPlan(id)
      if (plan.value?.id !== id || ownWritesInFlight > 0 || fresh.revision <= revision.value) return
      if (hasUnsavedEdits()) {
        holdForOutsideChange()
        return
      }
      adoptPlan(fresh)
      outsideChange.value = 'reloaded'
    } finally {
      checkingOutside = false
    }
  }

  function holdForOutsideChange(): void {
    cancelScheduledSave()
    dirtyDuringSave = false
    outsideChange.value = 'conflict'
    saveState.value = 'idle'
  }

  /**
   * Ends an outside-change conflict. `load` shows the version saved elsewhere
   * and discards the unsaved edits made here; `keep` saves this version over
   * it. Rejects when the plan cannot be read or saved, leaving the conflict
   * open so the user can try again.
   */
  async function resolveOutsideChange(choice: OutsideChangeChoice): Promise<void> {
    const id = plan.value?.id
    if (id === undefined || outsideChange.value !== 'conflict') return
    if (choice === 'load') {
      const fresh = await getPlan(id)
      adoptPlan(fresh)
      cancelScheduledSave()
      saveState.value = 'idle'
      saveError.value = null
      outsideChange.value = 'none'
      return
    }
    revision.value = await getPlanRevision(id)
    outsideChange.value = 'none'
    await saveNow()
  }

  /** Acknowledges a `reloaded` notice. */
  function dismissOutsideChange(): void {
    if (outsideChange.value === 'reloaded') outsideChange.value = 'none'
  }

  function syncHistoryFlags(): void {
    canUndo.value = undoStack.length > 0
    canRedo.value = redoStack.length > 0
  }

  function pushEntry(entry: HistoryEntry): void {
    undoStack.push(entry)
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift()
    redoStack = []
    syncHistoryFlags()
  }

  function record(command: EditorCommand, inverse: EditorCommand): void {
    if (transaction) {
      const key = updateKeyOf(command)
      if (key !== null) {
        const existing = transaction.commands.findIndex(
          (candidate) => updateKeyOf(candidate) === key,
        )
        if (existing !== -1) {
          transaction.commands[existing] = command
          return
        }
      }
      transaction.commands.push(command)
      transaction.inverses.push(inverse)
      return
    }
    pushEntry({ commands: [command], inverses: [inverse] })
  }

  /**
   * Swaps in the document an engine call produced, records each applied command
   * with its inverse (in the open transaction, if any) and schedules the
   * autosave. An engine call that applied nothing changes nothing.
   */
  function applyResult(result: EngineResult): void {
    if (result.applied.length === 0) return
    document.value = result.document
    documentVersion.value += 1
    for (const { command, inverse } of result.applied) {
      if (inverse !== null) record(command, inverse)
    }
    pruneSelection()
    scheduleSave()
  }

  /**
   * Applies `command` through the plan engine. A compound edit (a cascade, a
   * reshaped wall and the neighbours it pulls along, or a moved device and the
   * wires it carries) lands as ONE undo step: in the caller's transaction when
   * one is open, else in its own.
   */
  function mutate(command: EditorCommand): void {
    if (!document.value) return
    const current = gesture ?? beginGesture(document.value)
    const result = executeCommand(document.value, command, current)
    if (!result.compound) {
      applyResult(result)
      return
    }
    const ownTransaction = transaction === null
    if (ownTransaction) {
      beginTransaction()
      gesture = current
    }
    applyResult(result)
    if (ownTransaction) commitTransaction()
  }

  /** Starts coalescing mutations into a single undo step (no-op when one is open). */
  function beginTransaction(): void {
    if (transaction) return
    transaction = { commands: [], inverses: [] }
    gesture = document.value && beginGesture(document.value)
  }

  /**
   * Closes the open transaction, pushing its mutations as ONE undo step.
   *
   * Relations are adopted and dropped here rather than per mutation: a drag
   * emits a mutation per pointer move, and judging connectivity from each of
   * those would record every wall the dragged one brushed past on its way, and
   * forget the host of an end that leaves it and comes back
   * (`docs/WALL_NETWORK.md` §6). A gesture boundary is where the geometry means
   * something.
   */
  function commitTransaction(): void {
    if (!transaction) return
    if (document.value && gesture) {
      applyResult(settleRelations(document.value, gesture, wallsTouchedBy(transaction.commands)))
    }
    const entry = withoutReturned(transaction)
    transaction = null
    gesture = null
    if (entry.commands.length > 0) pushEntry(entry)
  }

  /** Reverts every mutation of the open transaction and discards it. */
  function abortTransaction(): void {
    if (!transaction) return
    const entry = transaction
    transaction = null
    gesture = null
    if (!document.value || entry.inverses.length === 0) return
    for (let i = entry.inverses.length - 1; i >= 0; i--) {
      document.value = applyCommand(document.value, entry.inverses[i])
    }
    documentVersion.value += 1
    pruneSelection()
    scheduleSave()
  }

  function undo(): void {
    if (!document.value || transaction) return
    const entry = undoStack.pop()
    if (!entry) {
      syncHistoryFlags()
      return
    }
    for (let i = entry.inverses.length - 1; i >= 0; i--) {
      document.value = applyCommand(document.value, entry.inverses[i])
    }
    redoStack.push(entry)
    documentVersion.value += 1
    syncHistoryFlags()
    pruneSelection()
    scheduleSave()
  }

  function redo(): void {
    if (!document.value || transaction) return
    const entry = redoStack.pop()
    if (!entry) {
      syncHistoryFlags()
      return
    }
    for (const command of entry.commands) {
      document.value = applyCommand(document.value, command)
    }
    undoStack.push(entry)
    documentVersion.value += 1
    syncHistoryFlags()
    pruneSelection()
    scheduleSave()
  }

  function select(refs: readonly ElementRef[], mode: SelectionMode = 'replace'): void {
    wireChoicePending.value = false
    const next = new Map<string, ElementRef>(mode === 'replace' ? [] : selection.value)
    for (const entry of refs) {
      const key = selectionKeyOf(entry)
      if (mode === 'toggle' && next.has(key)) {
        next.delete(key)
      } else {
        next.set(key, entry)
      }
    }
    selection.value = next
  }

  function clearSelection(): void {
    wireChoicePending.value = false
    if (selection.value.size > 0) selection.value = new Map()
  }

  function isSelected(elementRef: ElementRef): boolean {
    return selection.value.has(selectionKeyOf(elementRef))
  }

  /** Devices that deleting the selection would remove: selected, or attached to a selected wall. */
  const devicesAtRisk = computed<ReadonlySet<string>>(() =>
    document.value && (selectedDeviceIds.value.size > 0 || selectedWallIds.value.size > 0)
      ? devicesRemovedWith(document.value, selectedWallIds.value, selectedDeviceIds.value)
      : new Set(),
  )
  const devicesAtRiskCount = computed(() => devicesAtRisk.value.size)

  /** Wires that deleting those devices would take along: touching one, not selected themselves. */
  const wiresAtRiskCount = computed(() => {
    if (!document.value || devicesAtRisk.value.size === 0) return 0
    return wiresTouching(document.value, devicesAtRisk.value).filter(
      (wire) => !selectedWireIds.value.has(wire.id),
    ).length
  })

  /** Whether a delete is waiting for the user's reconnect-or-delete choice (spec W5). */
  const wireChoicePending = ref(false)
  const wireChoiceNeeded = computed(() => wireChoicePending.value && wiresAtRiskCount.value > 0)

  /**
   * Removes the whole selection from the document as a single undo step (spec E4).
   * When a device it would remove, selected or on a selected wall, has wires the
   * delete is held back, raising `wireChoiceNeeded`, until the caller passes how
   * to treat them (spec W5): `reconnect` bridges each circuit around the devices,
   * `delete` removes the wires. A bridge that lands on a device a later command
   * removes is bridged again there, so none is left on a deleted device.
   */
  function deleteSelection(wires?: DeviceWireDisposition): void {
    if (selection.value.size === 0) return
    if (wires === undefined && wiresAtRiskCount.value > 0) {
      wireChoicePending.value = true
      return
    }
    wireChoicePending.value = false
    beginTransaction()
    // Openings first so a selected opening on a selected wall is not removed
    // twice (the wall removal cascades to its remaining openings itself).
    for (const openingId of selectedOpeningIds.value) {
      mutate({ type: 'removeOpening', openingId })
    }
    for (const stairsId of selectedStairsIds.value) {
      mutate({ type: 'removeStairs', stairsId })
    }
    for (const labelId of selectedLabelIds.value) {
      mutate({ type: 'removeLabel', labelId })
    }
    for (const dimensionId of selectedDimensionIds.value) {
      mutate({ type: 'removeDimension', dimensionId })
    }
    for (const guideId of selectedGuideIds.value) {
      mutate({ type: 'removeGuide', guideId })
    }
    for (const wireId of selectedWireIds.value) {
      mutate({ type: 'removeWire', wireId })
    }
    for (const deviceId of selectedDeviceIds.value) {
      mutate({
        type: 'removeDevice',
        deviceId,
        ...deviceWireOptions(wires, new Set(), new Set([deviceId])),
      })
    }
    for (const wallId of selectedWallIds.value) {
      mutate({
        type: 'removeWall',
        wallId,
        ...deviceWireOptions(wires, new Set([wallId]), new Set()),
      })
    }
    if (selectedUnderlay.value) {
      mutate({ type: 'setUnderlay', underlay: null })
    }
    commitTransaction()
  }

  /** The wire options of a command removing these walls and devices, with ids enough for its bridges. */
  function deviceWireOptions(
    wires: DeviceWireDisposition | undefined,
    wallIds: ReadonlySet<string>,
    deviceIds: ReadonlySet<string>,
  ): DeviceWireOptions {
    if (wires !== 'reconnect' || !document.value) return { wires }
    const removed = devicesRemovedWith(document.value, wallIds, deviceIds)
    return {
      wires,
      bridgeWireIds: wiresTouching(document.value, removed).map(() => crypto.randomUUID()),
    }
  }

  function cancelWireChoice(): void {
    wireChoicePending.value = false
  }

  const clipboardCount = computed(() => deviceClipboard.value.length)

  /** Clones a device with a fresh id, offset by ~12" for paste/duplicate (spec D3). */
  function offsetDeviceCopy(device: Device): Device {
    const copy = copyDevice(device, crypto.randomUUID())
    const { attachment, position } = copy
    if (attachment) {
      const wall = document.value?.walls.find((candidate) => candidate.id === attachment.wall_id)
      const span = wall ? wallSegmentSpan(wall, attachment.segment_index) : null
      const targetT = attachment.t + PASTE_OFFSET_IN
      const t = span ? Math.max(0, Math.min(targetT, span.lengthIn)) : targetT
      return { ...copy, attachment: { ...attachment, t }, position: null }
    }
    return {
      ...copy,
      position: position
        ? { x: position.x + PASTE_OFFSET_IN, y: position.y + PASTE_OFFSET_IN }
        : null,
    }
  }

  /** Copies the selected devices into the session clipboard (spec D3); returns the count. */
  function copySelection(): number {
    const devices = selectedDevices.value
    if (devices.length === 0) return deviceClipboard.value.length
    deviceClipboard.value = devices.map((device) => copyDevice(device, device.id))
    return deviceClipboard.value.length
  }

  /** Adds offset clones of a device list as ONE undo step and selects them. */
  function insertDeviceCopies(devices: readonly Device[]): void {
    if (!document.value || devices.length === 0) return
    beginTransaction()
    const refs: ElementRef[] = []
    for (const device of devices) {
      const copy = offsetDeviceCopy(device)
      mutate({ type: 'addDevice', device: copy })
      refs.push({ kind: 'device', id: copy.id })
    }
    commitTransaction()
    if (refs.length > 0) select(refs, 'replace')
  }

  /** Pastes the clipboard devices, each offset ~12" (spec D3); one undo step. */
  function pasteClipboard(): void {
    insertDeviceCopies(deviceClipboard.value)
  }

  /** Duplicates the selected devices in place (Ctrl+D, spec D3); one undo step. */
  function duplicateSelection(): void {
    insertDeviceCopies(selectedDevices.value)
  }

  /** Drops selection entries whose element no longer exists (after remove/undo/redo). */
  function pruneSelection(): void {
    const doc = document.value
    if (!doc || selection.value.size === 0) return
    const existing: Record<ElementKind, ReadonlySet<string>> = {
      wall: new Set(doc.walls.map((wall) => wall.id)),
      opening: new Set(doc.openings.map((opening) => opening.id)),
      stairs: new Set(doc.stairs.map((stairs) => stairs.id)),
      label: new Set(doc.labels.map((label) => label.id)),
      dimension: new Set(doc.dimensions.map((dimension) => dimension.id)),
      device: new Set(doc.devices.map((device) => device.id)),
      wire: new Set(doc.wires.map((wire) => wire.id)),
      guide: new Set(doc.guides.map((guide) => guide.id)),
      underlay: doc.underlay ? new Set([UNDERLAY_ELEMENT_ID]) : new Set(),
    }
    let changed = false
    const next = new Map<string, ElementRef>()
    for (const [key, entry] of selection.value) {
      if (existing[entry.kind].has(entry.id)) {
        next.set(key, entry)
      } else {
        changed = true
      }
    }
    if (changed) selection.value = next
  }

  function scheduleSave(): void {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      void saveNow()
    }, AUTOSAVE_DEBOUNCE_MS)
  }

  async function saveNow(): Promise<void> {
    if (!plan.value || !document.value || outsideChange.value === 'conflict') return
    if (saving) {
      dirtyDuringSave = true
      return
    }
    saving = true
    ownWritesInFlight += 1
    saveState.value = 'saving'
    const id = plan.value.id
    try {
      const result = await savePlanDocument(id, {
        revision: revision.value,
        document: document.value,
      })
      revision.value = result.revision
      saveState.value = 'saved'
      saveError.value = null
    } catch (error) {
      if (error instanceof ApiError && error.status === HTTP_CONFLICT) {
        holdForOutsideChange()
      } else {
        saveState.value = 'error'
        saveError.value = error instanceof Error ? error.message : 'Autosave failed'
      }
    } finally {
      saving = false
      ownWritesInFlight -= 1
      if (dirtyDuringSave) {
        dirtyDuringSave = false
        scheduleSave()
      }
    }
  }

  /** Saves immediately if a debounced save is pending (e.g. when leaving the editor). */
  async function flushPendingSave(): Promise<void> {
    if (!saveTimer) return
    clearTimeout(saveTimer)
    saveTimer = null
    await saveNow()
  }

  /**
   * Patches the open plan's metadata (name and/or description, spec P5) via
   * the PATCH endpoint — metadata lives outside the document, so this never
   * touches the autosave loop or the undo history.
   */
  async function updateCurrentPlanMetadata(patch: PlanMetadataPatch): Promise<void> {
    if (!plan.value) return
    ownWritesInFlight += 1
    let updated: Plan
    try {
      updated = await updatePlanMetadata(plan.value.id, patch)
    } finally {
      ownWritesInFlight -= 1
    }
    plan.value = {
      ...plan.value,
      name: updated.name,
      description: updated.description,
      updated_at: updated.updated_at,
    }
    revision.value = updated.revision
  }

  return {
    plan,
    document,
    documentVersion,
    revision,
    saveState,
    saveError,
    outsideChange,
    canUndo,
    canRedo,
    selection,
    wallNetwork,
    guideLines,
    resolvedDimensions,
    clampedAttachments,
    selectedWallIds,
    selectedOpeningIds,
    selectedStairsIds,
    selectedLabelIds,
    selectedDimensionIds,
    selectedDeviceIds,
    selectedWireIds,
    selectedGuideIds,
    selectedWalls,
    selectedOpenings,
    selectedStairs,
    selectedLabels,
    selectedDimensions,
    selectedDevices,
    selectedWires,
    selectedGuides,
    selectedUnderlay,
    displayPrecisionIn,
    activeCircuitId,
    isolatedCircuitId,
    clipboardCount,
    loadPlan,
    nextCircuitColor,
    setActiveCircuit,
    toggleIsolatedCircuit,
    clearIsolation,
    mutate,
    beginTransaction,
    commitTransaction,
    abortTransaction,
    undo,
    redo,
    select,
    clearSelection,
    isSelected,
    deleteSelection,
    wireChoiceNeeded,
    devicesAtRiskCount,
    wiresAtRiskCount,
    cancelWireChoice,
    copySelection,
    pasteClipboard,
    duplicateSelection,
    flushPendingSave,
    updateCurrentPlanMetadata,
    checkForOutsideChange,
    resolveOutsideChange,
    dismissOutsideChange,
  }
})
