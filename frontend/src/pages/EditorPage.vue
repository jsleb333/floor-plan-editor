<script setup lang="ts">
import { TriangleAlert, X } from 'lucide-vue-next'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import AlignmentGuidesOverlay from '@/components/editor/AlignmentGuidesOverlay.vue'
import CalibrateOverlay from '@/components/editor/CalibrateOverlay.vue'
import ControlLinksLayer from '@/components/editor/ControlLinksLayer.vue'
import DeviceToolOverlay from '@/components/editor/DeviceToolOverlay.vue'
import DevicesLayer from '@/components/editor/DevicesLayer.vue'
import DimensionsLayer from '@/components/editor/DimensionsLayer.vue'
import EditorEmptyState from '@/components/editor/EditorEmptyState.vue'
import WireDeleteChoice from '@/components/editor/WireDeleteChoice.vue'
import EditorSidePanel from '@/components/editor/EditorSidePanel.vue'
import ExportDialog from '@/components/editor/ExportDialog.vue'
import GuidesLayer from '@/components/editor/GuidesLayer.vue'
import EditorStatusBar from '@/components/editor/EditorStatusBar.vue'
import EditorTopBar from '@/components/editor/EditorTopBar.vue'
import LabelsLayer from '@/components/editor/LabelsLayer.vue'
import ModeSwitcher from '@/components/editor/ModeSwitcher.vue'
import OpeningsLayer from '@/components/editor/OpeningsLayer.vue'
import OutsideChangeNotice from '@/components/editor/OutsideChangeNotice.vue'
import SelectionOverlay from '@/components/editor/SelectionOverlay.vue'
import ShortcutOverlay from '@/components/editor/ShortcutOverlay.vue'
import StairsLayer from '@/components/editor/StairsLayer.vue'
import TapeToolOverlay from '@/components/editor/TapeToolOverlay.vue'
import ToolRail from '@/components/editor/ToolRail.vue'
import UnderlayLayer from '@/components/editor/UnderlayLayer.vue'
import ViewportCanvas from '@/components/editor/ViewportCanvas.vue'
import WallSegmentMenu from '@/components/editor/WallSegmentMenu.vue'
import WallSplitOverlay from '@/components/editor/WallSplitOverlay.vue'
import WallToolOverlay from '@/components/editor/WallToolOverlay.vue'
import WallsLayer from '@/components/editor/WallsLayer.vue'
import WiresLayer from '@/components/editor/WiresLayer.vue'
import {
  MODES,
  TOOLS,
  WALL_ACTION_KEYS,
  armedDeviceTypeFor,
  modeForTool,
  startupStateFor,
  toolsForMode,
} from '@/components/editor/tools'
import type { ModeId, ToolId } from '@/components/editor/tools'
import { useCalibrateTool } from '@/composables/useCalibrateTool'
import { useCircuitValidation } from '@/composables/useCircuitValidation'
import { useControlLinkHover } from '@/composables/useControlLinkHover'
import { useDeviceTool } from '@/composables/useDeviceTool'
import { useDeviceVisibility } from '@/composables/useDeviceVisibility'
import type { DeviceDraft } from '@/composables/useDeviceTool'
import { useDimensionTool } from '@/composables/useDimensionTool'
import { useOpeningTool } from '@/composables/useOpeningTool'
import { useOutsideChangeWatch } from '@/composables/useOutsideChangeWatch'
import { useSegmentRefusal } from '@/composables/useSegmentRefusal'
import { useSelectTool } from '@/composables/useSelectTool'
import { useDeviceDisplaySize } from '@/composables/useDeviceDisplaySize'
import { nextScrollMode, useScrollMode } from '@/composables/useScrollMode'
import { useSnapSettings } from '@/composables/useSnapSettings'
import { useSnapping } from '@/composables/useSnapping'
import type { AlignmentGuidesView, SnapToggleId } from '@/composables/useSnapping'
import { useStairsTool } from '@/composables/useStairsTool'
import { useTapeTool } from '@/composables/useTapeTool'
import { useToolSelection } from '@/composables/useToolSelection'
import { useUnderlayImage } from '@/composables/useUnderlayImage'
import { isTypingTarget, useToolShortcuts } from '@/composables/useToolShortcuts'
import { BASE_PIXELS_PER_INCH } from '@/composables/useViewport'
import type { PressModifiers } from '@/composables/useViewportGestures'
import { useWallSplitPick } from '@/composables/useWallSplitPick'
import { wireTargetRefusal } from '@/engine/wireCircuits'
import { useWireTool } from '@/composables/useWireTool'
import { isBufferKey, useWallTool } from '@/composables/useWallTool'
import { isSourceType } from '@/devices/catalog'
import type { EditorCommand, WallSplitPoint } from '@/engine/commands'
import { planJoinWalls, planSplitWall } from '@/engine/wallSplitJoin'
import { planContentBounds } from '@/export/svgExport'
import { planIdFromRoute } from '@/router'
import { useDeviceMruStore } from '@/stores/deviceMru'
import { useEditorStore } from '@/stores/editor'
import type { OutsideChangeChoice } from '@/stores/editor'
import { useLayersStore } from '@/stores/layers'
import { usePreferencesStore } from '@/stores/preferences'
import type {
  Circuit,
  ControlLink,
  Device,
  DeviceType,
  Dimension,
  Guide,
  Label,
  Opening,
  Point,
  Stairs,
  Underlay,
  Viewport,
  Wall,
  Wire,
} from '@/types/plan'
import { controlLinkKind } from '@/utils/circuits'
import { deviceScreenScale, deviceWorldPlacement } from '@/utils/geometry'
import type { GuideLine } from '@/utils/geometry'
import { deviceAtPoint } from '@/utils/hitTest'
import {
  PRESET_LIST_NAMES,
  resolve as resolvePresetList,
  withValue as withPresetValue,
} from '@/utils/presetLists'
import type { PresetListName } from '@/utils/presetLists'
import { formatInches } from '@/utils/units'

type LoadState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready' }

/** Default text and cap height of a freshly placed label (spec S7). */
const DEFAULT_LABEL_TEXT = 'Room'
const DEFAULT_LABEL_SIZE_IN = 8

/** Fallback draft for an armed type with no last-used overrides yet (spec E8/§6.1). */
const EMPTY_DEVICE_DRAFT: DeviceDraft = {
  label: null,
  load_w: null,
  length_in: null,
  depth_in: null,
}

const ARROW_NUDGES: Record<string, { dx: number; dy: number }> = {
  ArrowLeft: { dx: -1, dy: 0 },
  ArrowRight: { dx: 1, dy: 0 },
  ArrowUp: { dx: 0, dy: -1 },
  ArrowDown: { dx: 0, dy: 1 },
}

/** How long a transient status-bar notice stays visible (spec §6.2, quiet feedback). */
const STATUS_NOTICE_MS = 4000
/** How long the "updated from outside" notice stays before it dismisses itself. */
const OUTSIDE_CHANGE_NOTICE_MS = 6000

/**
 * Screen pixels the floating chrome occludes per side (spec §6.1), fed to
 * zoom-to-fit: left = ruler strip (24px) + rail (12px margin + 44px pill +
 * 12px gap); right = side panel (12px + 288px + 12px); top = ruler (24px) +
 * mode pill (12px + 44px). Mirrors the chrome's Tailwind sizing (h-6/w-6
 * rulers, m-3, w-72, h-9 segments + p-1).
 */
const FIT_CHROME_INSETS = { left: 92, right: 312, top: 80, bottom: 0 }

/**
 * Opacity structure renders at in Electrical mode (spec E10, context dimming),
 * so devices and wires read first. Dimmed elements stay selectable and
 * snappable — opacity never touches hit testing.
 */
const STRUCTURE_DIM_OPACITY = 0.4

/** Tools whose click selects the device under the cursor (spec E2/E8). */
const DEVICE_PICKING_TOOLS: ReadonlySet<ToolId> = new Set<ToolId>(['select', 'device'])

/** Digits the Wire tool reads as "make circuit N active" (spec W1). */
const CIRCUIT_DIGIT_KEY = /^[1-9]$/

const route = useRoute()
const editorStore = useEditorStore()
const layersStore = useLayersStore()
const deviceMruStore = useDeviceMruStore()
const {
  plan,
  document: planDocument,
  saveState,
  saveError,
  outsideChange,
} = storeToRefs(editorStore)
const { validation, warningCount } = useCircuitValidation()
// Saves this editor did not make (the plan CLI, another tab) show up here
// within seconds, instead of on the next reload.
const { error: outsideCheckError } = useOutsideChangeWatch(() =>
  editorStore.checkForOutsideChange(),
)

const loadState = ref<LoadState>({ status: 'loading' })
/** The workspace mode: it scopes the tool rail and the chorded letters (spec E10). */
const activeMode = ref<ModeId>('structure')
const activeTool = ref<ToolId>('select')
const cursorWorld = ref<Point | null>(null)
const currentViewport = ref<Viewport | null>(null)
const initialViewport = ref<Viewport | null>(null)
const pageError = ref<string | null>(null)
const canvas = ref<InstanceType<typeof ViewportCanvas> | null>(null)

const planId = computed(() => planIdFromRoute(route))
const zoomPercent = computed(() => Math.round((currentViewport.value?.zoom ?? 1) * 100))
/** The tools the rail offers in the active mode (spec E10, §6.1). */
const railTools = computed(() => toolsForMode(activeMode.value))
/** Rail tools refused because the layer they write to is locked (spec E7). */
const lockedToolIds = computed(
  () =>
    new Set(railTools.value.filter((tool) => layersStore.isToolLocked(tool.id)).map((t) => t.id)),
)
/** Structure fades behind the electrical layout while wiring (spec E10). */
const structureOpacity = computed(() =>
  activeMode.value === 'electrical' ? STRUCTURE_DIM_OPACITY : 1,
)
const thicknessPresetsIn = computed<readonly number[]>(
  () => planDocument.value?.thickness_presets_in ?? [],
)
const documentWalls = computed<readonly Wall[]>(() => planDocument.value?.walls ?? [])
const documentOpenings = computed<readonly Opening[]>(() => planDocument.value?.openings ?? [])
const documentStairs = computed<readonly Stairs[]>(() => planDocument.value?.stairs ?? [])
const documentLabels = computed<readonly Label[]>(() => planDocument.value?.labels ?? [])
/** Dimensions with their anchored ends resolved (spec S8): what hit-tests and drags read. */
const documentDimensions = computed<readonly Dimension[]>(() => editorStore.resolvedDimensions)
const documentGuides = computed<readonly Guide[]>(() => planDocument.value?.guides ?? [])
const documentDevices = computed<readonly Device[]>(() => planDocument.value?.devices ?? [])
const documentWires = computed<readonly Wire[]>(() => planDocument.value?.wires ?? [])
const documentCircuits = computed<readonly Circuit[]>(() => planDocument.value?.circuits ?? [])
const documentControlLinks = computed<readonly ControlLink[]>(
  () => planDocument.value?.control_links ?? [],
)
const catalogDefaults = computed<Record<string, number>>(
  () => planDocument.value?.catalog_defaults ?? {},
)
/** Effective display precision, fed to every live length label (spec §5.9 tier 2). */
const displayPrecisionIn = computed(() => editorStore.displayPrecisionIn)
/** The document's raw precision override (null = app preference), for the settings select. */
const documentDisplayPrecisionIn = computed<number | null>(
  () => planDocument.value?.display_precision_in ?? null,
)
const documentUnderlay = computed<Underlay | null>(() => planDocument.value?.underlay ?? null)
const { href: underlayHref, size: underlayImageSize } = useUnderlayImage(
  computed(() => documentUnderlay.value?.image_ref ?? null),
)
const pixelsPerInch = computed(() => (currentViewport.value?.zoom ?? 1) * BASE_PIXELS_PER_INCH)
const selectedWalls = computed(() => editorStore.selectedWalls)
const selectedOpenings = computed(() => editorStore.selectedOpenings)
const selectedStairs = computed(() => editorStore.selectedStairs)
const selectedLabels = computed(() => editorStore.selectedLabels)
const selectedDimensions = computed(() => editorStore.selectedDimensions)
const selectedDevices = computed(() => editorStore.selectedDevices)
const selectedWires = computed(() => editorStore.selectedWires)
const selectedGuides = computed(() => editorStore.selectedGuides)
/**
 * The guides the user can actually see, as world lines (spec S9): hiding the
 * layer must also stop guides from snapping and from being clickable, so the
 * toggle is applied once here and the empty list is what the engines receive.
 */
const visibleGuideLines = computed<readonly GuideLine[]>(() =>
  layersStore.guidesVisible ? editorStore.guideLines : [],
)
const deviceArmedType = ref<DeviceType | null>(null)
/** Per-type last-used device draft, edited via `DeviceToolOptions` (spec E8/§6.1). */
const deviceDraftsByType = ref<Partial<Record<DeviceType, DeviceDraft>>>({})
/** The armed type's draft, or the empty draft while nothing is armed. */
const armedDeviceDraft = computed<DeviceDraft>(() => {
  const type = deviceArmedType.value
  return type ? (deviceDraftsByType.value[type] ?? EMPTY_DEVICE_DRAFT) : EMPTY_DEVICE_DRAFT
})
/** The switch a control link is being armed from (pick-target mode, spec D6), else null. */
const armedControlLinkSwitchId = ref<string | null>(null)
/**
 * Transient would-be wall while the inspector's reference-side options or
 * swap button are hovered (spec S1a) — previewed on the canvas, never stored
 * in the document and never entering the undo history.
 */
const wallReferencePreview = ref<Wall | null>(null)
/** Whether the export options modal is open (spec X4). */
const showExportDialog = ref(false)
/** Whether the keyboard-shortcut reference overlay is open (spec §6, '?'). */
const showShortcuts = ref(false)
/** Transient quiet notice shown in the status bar (spec §6.2), else null. */
const statusNotice = ref<string | null>(null)
let statusNoticeTimer: ReturnType<typeof setTimeout> | null = null
/** A resolve of an outside-change conflict in flight, and why the last one failed. */
const outsideChangeBusy = ref(false)
const outsideChangeError = ref<string | null>(null)
let outsideChangeNoticeTimer: ReturnType<typeof setTimeout> | null = null
/**
 * Whether the empty-state hint was dismissed for this plan (spec E9): once
 * the user starts a wall, imports an underlay or picks an entry path, the
 * hint never comes back for the session, even if the plan empties again.
 */
const emptyStateDismissed = ref(false)
/** Whether the user closed the notice for the CURRENT autosave failure. */
const saveErrorDismissed = ref(false)

/** Whether the plan already contains a closed wall loop (spec S1d). */
const hasClosedLoop = computed(() => documentWalls.value.some((wall) => wall.closed))

/**
 * The autosave-failure notice (spec P3). "save failed" in the top bar, with the
 * reason hidden in a `title` tooltip, is far too quiet for the one message that
 * means the work on screen exists nowhere else — and the browser build makes it
 * likelier, since a full quota fails every save from then on. The notice is a
 * strip above the canvas rather than an overlay on it, so it can never sit over
 * the floating rail, panel or mode switcher.
 */
const showSaveErrorNotice = computed(() => saveState.value === 'error' && !saveErrorDismissed.value)

/** The E9 empty-state hint: only over a truly empty plan (no walls, no underlay). */
const showEmptyState = computed(
  () =>
    loadState.value.status === 'ready' &&
    !emptyStateDismissed.value &&
    documentWalls.value.length === 0 &&
    documentUnderlay.value === null,
)

/** Circuit ids currently shown on the canvas — the export dialog's default selection. */
const visibleCircuitIds = computed<string[]>(() =>
  documentCircuits.value
    .filter((circuit) => layersStore.isCircuitAxisVisible(circuit.id, 'wires'))
    .map((circuit) => circuit.id),
)

/** The active circuit's colour and name, echoed in the status bar while wiring (spec §6.1). */
const activeCircuit = computed<Circuit | null>(
  () =>
    documentCircuits.value.find((circuit) => circuit.id === editorStore.activeCircuitId) ?? null,
)

/**
 * Devices kept full-colour under circuit isolation (spec C5): the isolated
 * circuit's connected devices plus every source — the panel and any feed from
 * another floor. `null` = no isolation.
 */
const isolationHighlightIds = computed<ReadonlySet<string> | null>(() => {
  const isolated = editorStore.isolatedCircuitId
  if (isolated === null) return null
  const ids = new Set<string>()
  const load = validation.value.circuits.find((circuit) => circuit.circuit_id === isolated)
  for (const id of load?.connected_device_ids ?? []) ids.add(id)
  for (const device of documentDevices.value) {
    if (isSourceType(device.type)) ids.add(device.id)
  }
  return ids
})

/**
 * Membership is computed once here and passed to the devices layer, which so
 * shares this page's single validation pass. Every tool that picks a device
 * picks among the drawn ones, so a click never lands on one the user can't see.
 */
const { circuitMembership, circuitHiddenDeviceIds, drawnDevices } = useDeviceVisibility(validation)

const { gridSizeIn } = storeToRefs(usePreferencesStore())
const snapSettings = { ...useSnapSettings(), gridSizeIn }
const { grid: snapGrid, angle: snapAngle, walls: snapWalls } = snapSettings
const scrollMode = useScrollMode()
const deviceDisplaySize = useDeviceDisplaySize()
/** Scale device pictograms draw and hit-test at (spec D4): zoom-damped, times the user's size. */
const deviceGlyphScale = computed(() =>
  deviceScreenScale(pixelsPerInch.value, deviceDisplaySize.size.value),
)

const snapping = useSnapping({
  walls: documentWalls,
  network: computed(() => editorStore.wallNetwork),
  guideLines: visibleGuideLines,
  pixelsPerInch,
  settings: snapSettings,
})

const wallTool = useWallTool({
  snapping,
  walls: documentWalls,
  network: computed(() => editorStore.wallNetwork),
  presetsIn: thicknessPresetsIn,
  hasClosedLoop,
  onAutoPreset: (thicknessIn) =>
    showStatusNotice(`Interior preset selected — ${formatInches(thicknessIn)}`),
  commit: (wall, joints) => editorStore.mutate({ type: 'addWall', wall, joints }),
  displayPrecisionIn,
})
const {
  preview: wallPreview,
  inputBuffer: wallInputBuffer,
  reference: wallReference,
  thicknessIn: wallThicknessIn,
  color: wallColorOverride,
  isDrawing: wallDrawing,
} = wallTool

const selectTool = useSelectTool({
  store: editorStore,
  walls: documentWalls,
  openings: documentOpenings,
  stairs: documentStairs,
  labels: documentLabels,
  dimensions: documentDimensions,
  devices: documentDevices,
  pickableDevices: drawnDevices,
  wires: documentWires,
  isCircuitWiresVisible: (circuitId) => layersStore.isCircuitAxisVisible(circuitId, 'wires'),
  isKindEditable: layersStore.isElementKindEditable,
  guideLines: visibleGuideLines,
  network: computed(() => editorStore.wallNetwork),
  underlay: documentUnderlay,
  underlayImageSize,
  pixelsPerInch,
  deviceGlyphScale,
  snapSettings,
  displayPrecisionIn,
  onSegmentEdit: (refusal) => reportSegmentEdit(refusal),
})

/** Picks where the selected wall splits on the canvas (spec S3), armed from the Inspector or K. */
const splitPick = useWallSplitPick({ document: planDocument, pixelsPerInch })
const { armedWallId: splitArmedWallId, target: splitTarget } = splitPick

/** The sole selected wall: the one the Inspector's split actions and K act on. */
const soleSelectedWallId = computed<string | null>(() => {
  const refs = [...editorStore.selection.values()]
  return refs.length === 1 && refs[0].kind === 'wall' ? refs[0].id : null
})

const { refusal: segmentRefusal, report: reportSegmentEdit } = useSegmentRefusal({
  wallId: soleSelectedWallId,
  flash: selectTool.flashLock,
})

/** Where the segment menu is open, in window pixels, or null (spec S3b). */
const segmentMenuAt = ref<Point | null>(null)

/** The open segment menu: it acts on the active segment, so it goes when that does. */
const segmentMenu = computed<{ wall: Wall; segmentIndex: number; at: Point } | null>(() => {
  const active = selectTool.activeSegment.value
  const wall = documentWalls.value.find((candidate) => candidate.id === active?.wallId)
  if (!segmentMenuAt.value || !active || !wall) return null
  return { wall, segmentIndex: active.segmentIndex, at: segmentMenuAt.value }
})

/** Two selected walls, in selection order, when they are the whole selection (spec S3). */
const joinPair = computed<[string, string] | null>(() => {
  const refs = [...editorStore.selection.values()]
  if (refs.length !== 2 || refs.some((ref) => ref.kind !== 'wall')) return null
  return [refs[0].id, refs[1].id]
})

/**
 * What joining the selected pair would do, shown before it is committed (spec
 * E6): refused with the reason, or allowed with a note when the merged wall
 * takes the first wall's colour over a different one.
 */
const joinOffer = computed<
  { ok: true; note: string | null } | { ok: false; reason: string } | null
>(() => {
  const pair = joinPair.value
  const document = planDocument.value
  if (!pair || !document) return null
  const plan = planJoinWalls(document, { type: 'joinWalls', wallId: pair[0], otherWallId: pair[1] })
  if (!plan.ok) return { ok: false, reason: plan.reason }
  const [first, second] = pair.map((id) => document.walls.find((wall) => wall.id === id))
  return {
    ok: true,
    note:
      first && second && first.color !== second.color
        ? "Takes the first selected wall's colour."
        : null,
  }
})
const { preview: selectPreview, inputBuffer: selectInputBuffer } = selectTool

/**
 * Hovering shows a device's control links (spec D6) where a click would select
 * it. A drag or a band only passes over devices, and an armed wall split takes
 * the next click, so neither counts as hovering.
 */
const controlLinkHoverActive = computed(
  () =>
    DEVICE_PICKING_TOOLS.has(activeTool.value) &&
    !selectTool.isDragging.value &&
    selectPreview.value.band === null &&
    splitArmedWallId.value === null,
)
const hoveredLinkedDeviceId = useControlLinkHover({
  cursor: cursorWorld,
  active: controlLinkHoverActive,
  controlLinks: documentControlLinks,
  devices: drawnDevices,
  walls: documentWalls,
  deviceGlyphScale,
})

/** Place-then-tweak, edit-in-tool and Esc-clears-selection for placement tools (spec E8). */
const toolSelection = useToolSelection({
  store: editorStore,
  walls: documentWalls,
  openings: documentOpenings,
  stairs: documentStairs,
  labels: documentLabels,
  dimensions: documentDimensions,
  devices: drawnDevices,
  pixelsPerInch,
  deviceGlyphScale,
  isKindEditable: layersStore.isElementKindEditable,
})

const wireTool = useWireTool({
  activeCircuitId: computed({
    get: () => editorStore.activeCircuitId,
    set: (value) => editorStore.setActiveCircuit(value),
  }),
  circuits: documentCircuits,
  devices: documentDevices,
  pickableDevices: drawnDevices,
  walls: documentWalls,
  commit: (wire) => editorStore.mutate({ type: 'addWire', wire }),
  onRequireCircuit: () =>
    showStatusNotice('Create a circuit first — the Wire tool lists them in the panel.'),
  refusalFor: (circuitId, fromId, toId) =>
    planDocument.value ? wireTargetRefusal(planDocument.value, circuitId, fromId, toId) : null,
  onRefused: showStatusNotice,
  deviceGlyphScale,
})

const wireHoverNotice = computed(() =>
  activeTool.value === 'wire' ? wireTool.hoverRefusal.value : null,
)

const deviceTool = useDeviceTool({
  armedType: deviceArmedType,
  walls: documentWalls,
  pixelsPerInch,
  snapSettings,
  commit: toolSelection.placeThenTweak('device', (device) =>
    editorStore.mutate({ type: 'addDevice', device }),
  ),
  drafts: deviceDraftsByType,
  displayPrecisionIn,
})

const calibrateTool = useCalibrateTool({
  underlay: documentUnderlay,
  commit: (underlay) => editorStore.mutate({ type: 'setUnderlay', underlay }),
  onApplied: () => {
    activeTool.value = 'select'
  },
  displayPrecisionIn,
})
const { preview: calibratePreview, inputBuffer: calibrateInputBuffer } = calibrateTool

const openingKind = computed<'door' | 'window'>(() =>
  activeTool.value === 'window' ? 'window' : 'door',
)
const openingTool = useOpeningTool({
  kind: openingKind,
  walls: documentWalls,
  pixelsPerInch,
  commit: toolSelection.placeThenTweak('opening', (opening) =>
    editorStore.mutate({ type: 'addOpening', opening }),
  ),
})
const {
  widthIn: openingWidthIn,
  style: openingStyle,
  hinge: openingHinge,
  swing: openingSwing,
  inputBuffer: openingInputBuffer,
} = openingTool

/** Width presets for the door/window tool's current kind (spec §5.9 tier 2). */
const openingWidthPresetsIn = computed<readonly number[]>(() =>
  resolvePresetList(
    openingKind.value === 'window' ? PRESET_LIST_NAMES.windowWidth : PRESET_LIST_NAMES.doorWidth,
    planDocument.value,
  ),
)

const stairsTool = useStairsTool({
  snapping,
  commit: toolSelection.placeThenTweak('stairs', (stairs) =>
    editorStore.mutate({ type: 'addStairs', stairs }),
  ),
  displayPrecisionIn,
})
const {
  widthIn: stairsWidthIn,
  direction: stairsDirection,
  inputBuffer: stairsInputBuffer,
} = stairsTool

/** Stair-width presets, resolved from the document (spec §5.9 tier 2). */
const stairsWidthPresetsIn = computed<readonly number[]>(() =>
  resolvePresetList(PRESET_LIST_NAMES.stairsWidth, planDocument.value),
)

const dimensionTool = useDimensionTool({
  snapping,
  walls: documentWalls,
  network: computed(() => editorStore.wallNetwork),
  commit: toolSelection.placeThenTweak('dimension', (dimension) =>
    editorStore.mutate({ type: 'addDimension', dimension }),
  ),
})

const tapeTool = useTapeTool({
  snapping,
  walls: documentWalls,
  guides: documentGuides,
  commit: (guide) => editorStore.mutate({ type: 'addGuide', guide }),
  displayPrecisionIn,
})

const statusInputBuffer = computed(() => {
  if (activeTool.value === 'wall') return wallInputBuffer.value
  if (activeTool.value === 'select') return selectInputBuffer.value
  if (activeTool.value === 'calibrate') return calibrateInputBuffer.value
  if (activeTool.value === 'device') return deviceTool.inputBuffer.value
  if (activeTool.value === 'door' || activeTool.value === 'window') return openingInputBuffer.value
  if (activeTool.value === 'stairs') return stairsInputBuffer.value
  if (activeTool.value === 'measure') return tapeTool.inputBuffer.value
  return ''
})

/** What the typed value sets, which depends on the tool and what it is doing (spec S2a). */
const statusInputLabel = computed(() => {
  switch (activeTool.value) {
    case 'wall':
      return wallDrawing.value ? 'Typed length' : 'Typed offset'
    case 'select':
      return selectTool.isDragging.value ? 'Typed offset' : 'Typed length'
    case 'device':
      return 'Typed offset'
    case 'door':
    case 'window':
      return 'Typed width'
    case 'measure':
      return tapePreview.value?.mode === 'offset' ? 'Typed offset' : 'Typed angle'
    default:
      return 'Typed length'
  }
})

const overlayFlashes = computed(() =>
  selectPreview.value.lockFlash ? [selectPreview.value.lockFlash] : [],
)

const openingPreview = computed(() =>
  activeTool.value === 'door' || activeTool.value === 'window' ? openingTool.preview.value : null,
)
const stairsPreview = computed(() =>
  activeTool.value === 'stairs' ? stairsTool.preview.value : null,
)
const dimensionPreview = computed(() =>
  activeTool.value === 'dimension' ? dimensionTool.preview.value : null,
)
const devicePreview = computed(() =>
  activeTool.value === 'device' ? deviceTool.preview.value : null,
)
const tapePreview = computed(() => (activeTool.value === 'measure' ? tapeTool.preview.value : null))

/** S1e alignment guides of the active drawing tool, feeding the shared overlay. */
const alignmentGuidesView = computed<AlignmentGuidesView | null>(() => {
  if (activeTool.value === 'wall') {
    const preview = wallPreview.value
    return preview?.point && preview.alignmentGuides.length > 0
      ? { point: preview.point, guides: preview.alignmentGuides }
      : null
  }
  if (activeTool.value === 'stairs') {
    const guides = stairsTool.alignmentGuides.value
    const origin = stairsPreview.value?.origin
    return origin && guides.length > 0 ? { point: origin, guides } : null
  }
  if (activeTool.value === 'dimension') {
    const preview = dimensionPreview.value
    return preview?.point && preview.alignmentGuides.length > 0
      ? { point: preview.point, guides: preview.alignmentGuides }
      : null
  }
  return null
})
const deviceChips = computed(() => (activeTool.value === 'device' ? deviceTool.chips.value : []))

function deviceCenterById(deviceId: string | null): Point | null {
  if (!deviceId) return null
  const device = documentDevices.value.find((candidate) => candidate.id === deviceId)
  return device ? (deviceWorldPlacement(device, documentWalls.value)?.position ?? null) : null
}

const wirePreview = computed(() => (activeTool.value === 'wire' ? wireTool.preview.value : null))
const wireSourceCenter = computed(() =>
  activeTool.value === 'wire' ? deviceCenterById(wireTool.sourceId.value) : null,
)
const wireHoverCenter = computed(() =>
  activeTool.value === 'wire' ? deviceCenterById(wireTool.hoveredId.value) : null,
)
const controlLinkArmedCenter = computed(() => deviceCenterById(armedControlLinkSwitchId.value))
const activeCalibratePreview = computed(() =>
  activeTool.value === 'calibrate' ? calibratePreview.value : null,
)

async function load(): Promise<void> {
  loadState.value = { status: 'loading' }
  try {
    const loaded = await editorStore.loadPlan(planId.value)
    initialViewport.value = loaded.document.viewport
    currentViewport.value = loaded.document.viewport
    emptyStateDismissed.value = false
    loadState.value = { status: 'ready' }
    const startup = startupStateFor(loaded.document)
    // Restoring a session is not a user mode switch: the mode is adopted
    // directly, keeping `setMode`'s selection reset out of the way.
    activeMode.value = startup.mode
    applyStartupTool(startup.tool)
  } catch (error) {
    loadState.value = {
      status: 'error',
      message: error instanceof Error ? error.message : 'Failed to load the plan',
    }
  }
}

/**
 * Content-aware startup (spec E9): arms the wall tool on a wall-less plan,
 * else restores the saved session's tool. Changing `activeTool` arms through
 * its watcher; when the resolved tool is already active (e.g. switching
 * between two empty plans) the wall tool is re-armed explicitly so the S1d
 * smart preset still applies.
 */
function applyStartupTool(tool: ToolId): void {
  if (activeTool.value === tool) {
    if (tool === 'wall') wallTool.arm()
    return
  }
  activeTool.value = tool
}

/**
 * Switches workspace mode (spec E10). The switch lands on Select with an
 * empty selection so the new mode opens on its overview, and drops any
 * circuit isolation: an isolated canvas whose isolate toggle lives in a mode
 * the user just left is a trap.
 */
function setMode(mode: ModeId): void {
  if (activeMode.value === mode) return
  activeMode.value = mode
  activeTool.value = 'select'
  editorStore.clearSelection()
  editorStore.clearIsolation()
}

/**
 * Opens the Structure overview, where the clamped elements are listed (spec
 * §4.2). Unlike a mode switch it also works from within the mode, since an
 * armed tool or a selection would keep the overview closed.
 */
function showClampedAttachments(): void {
  setMode('structure')
  activeTool.value = 'select'
  editorStore.clearSelection()
}

async function handleOutsideChangeChoice(choice: OutsideChangeChoice): Promise<void> {
  outsideChangeBusy.value = true
  outsideChangeError.value = null
  try {
    await editorStore.resolveOutsideChange(choice)
  } catch (error) {
    outsideChangeError.value = error instanceof Error ? error.message : 'Unexpected error'
  } finally {
    outsideChangeBusy.value = false
  }
}

function showStatusNotice(message: string): void {
  statusNotice.value = message
  if (statusNoticeTimer) clearTimeout(statusNoticeTimer)
  statusNoticeTimer = setTimeout(() => {
    statusNotice.value = null
    statusNoticeTimer = null
  }, STATUS_NOTICE_MS)
}

function closeSegmentMenu(): void {
  segmentMenuAt.value = null
}

/**
 * Opens the segment menu on a wall under Select (spec S3b). Anywhere else the
 * right-click stays the browser's; an armed pick is waiting for its own click.
 */
function handleCanvasContextMenu(point: Point, event: MouseEvent): void {
  if (activeTool.value !== 'select') return
  if (armedControlLinkSwitchId.value !== null || splitArmedWallId.value !== null) return
  if (!selectTool.activateSegmentAt(point)) return
  event.preventDefault()
  segmentMenuAt.value = { x: event.clientX, y: event.clientY }
}

function handleViewportChange(viewport: Viewport): void {
  closeSegmentMenu()
  currentViewport.value = viewport
  editorStore.mutate({ type: 'setViewport', viewport })
}

async function handleRename(name: string): Promise<void> {
  pageError.value = null
  try {
    await editorStore.updateCurrentPlanMetadata({ name })
  } catch (error) {
    pageError.value = error instanceof Error ? error.message : 'Failed to rename the plan'
  }
}

async function handleUpdateDescription(description: string): Promise<void> {
  pageError.value = null
  try {
    await editorStore.updateCurrentPlanMetadata({ description })
  } catch (error) {
    pageError.value = error instanceof Error ? error.message : 'Failed to update the description'
  }
}

function handleSetThicknessPresets(presetsIn: number[]): void {
  editorStore.mutate({ type: 'setThicknessPresets', presetsIn })
}

function handleSetDisplayPrecision(precisionIn: number | null): void {
  editorStore.mutate({ type: 'setDisplayPrecision', precisionIn })
}

/** Grows preset list `name` with `widthIn` (spec §5.9 tier 2); never enters undo history. */
function addPresetValue(name: PresetListName, widthIn: number): void {
  const current = resolvePresetList(name, planDocument.value)
  editorStore.mutate({ type: 'setPresetList', name, valuesIn: withPresetValue(current, widthIn) })
}

function handleAddOpeningWidthPreset(widthIn: number): void {
  addPresetValue(
    openingKind.value === 'window' ? PRESET_LIST_NAMES.windowWidth : PRESET_LIST_NAMES.doorWidth,
    widthIn,
  )
}

function handleAddStairsWidthPreset(widthIn: number): void {
  addPresetValue(PRESET_LIST_NAMES.stairsWidth, widthIn)
}

function handleCursorMove(point: Point | null): void {
  cursorWorld.value = point
  wallTool.setCursor(point)
  openingTool.setCursor(point)
  stairsTool.setCursor(point)
  dimensionTool.setCursor(point)
  tapeTool.setCursor(point)
  deviceTool.setCursor(point)
  wireTool.setCursor(point)
  if (point && activeTool.value === 'select') selectTool.onPointerMove(point)
  splitPick.setCursor(point)
  if (activeTool.value === 'calibrate') calibrateTool.setCursor(point)
}

const commitLabel = toolSelection.placeThenTweak('label', (label: Label) =>
  editorStore.mutate({ type: 'addLabel', label }),
)

function placeLabel(point: Point): void {
  commitLabel({
    id: crypto.randomUUID(),
    position: { ...point },
    text: DEFAULT_LABEL_TEXT,
    size_in: DEFAULT_LABEL_SIZE_IN,
    rotation_deg: 0,
  })
}

/** Creates a control link from the armed switch to the picked device (spec D6). */
function pickControlLinkTarget(point: Point): void {
  const switchId = armedControlLinkSwitchId.value
  if (!switchId) return
  const target = deviceAtPoint(
    point,
    drawnDevices.value,
    documentWalls.value,
    deviceGlyphScale.value,
  )
  if (!target || target.id === switchId) return
  const switchDevice = documentDevices.value.find((device) => device.id === switchId)
  if (!switchDevice) {
    armedControlLinkSwitchId.value = null
    return
  }
  editorStore.mutate({
    type: 'addControlLink',
    link: {
      id: crypto.randomUUID(),
      switch_id: switchId,
      target_id: target.id,
      kind: controlLinkKind(switchDevice.type, target.type),
    },
  })
  armedControlLinkSwitchId.value = null
}

/**
 * Splits a wall as one undo step (spec S3), then selects the pieces so the
 * Inspector shows them and J joins them back. A refusal is reported instead.
 */
function splitWall(wallId: string, at: WallSplitPoint): void {
  const document = planDocument.value
  if (!document) return
  const command: Extract<EditorCommand, { type: 'splitWall' }> = {
    type: 'splitWall',
    wallId,
    at,
    newWallId: crypto.randomUUID(),
  }
  const plan = planSplitWall(document, command)
  if (!plan.ok) {
    showStatusNotice(plan.reason)
    return
  }
  splitPick.preview(wallId, null)
  splitPick.disarm()
  editorStore.mutate(command)
  const pieces = [wallId, command.newWallId].filter((id) =>
    planDocument.value?.walls.some((wall) => wall.id === id),
  )
  editorStore.select(pieces.map((id) => ({ kind: 'wall' as const, id })))
}

/** Splits at the point the armed pick previews; a click off the wall only says how to aim. */
function pickSplitPoint(): void {
  const target = splitTarget.value
  if (!target) {
    showStatusNotice('Click on the wall where it splits — Esc cancels.')
    return
  }
  if (target.refusal) showStatusNotice(target.refusal)
  else splitWall(target.wallId, target.at)
}

function toggleSplitPick(): void {
  if (splitArmedWallId.value !== null) splitPick.disarm()
  else if (soleSelectedWallId.value !== null) splitPick.arm(soleSelectedWallId.value)
}

function handleSplitAtVertex(wallId: string, vertexIndex: number): void {
  splitWall(wallId, { vertex_index: vertexIndex })
}

function handlePreviewSplitVertex(wallId: string, vertexIndex: number | null): void {
  splitPick.preview(wallId, vertexIndex === null ? null : { vertex_index: vertexIndex })
}

/** Merges the two selected walls into the first (spec S3), or says why it cannot. */
function joinSelectedWalls(): void {
  const pair = joinPair.value
  const offer = joinOffer.value
  if (!pair || !offer) return
  if (!offer.ok) {
    showStatusNotice(offer.reason)
    return
  }
  editorStore.mutate({ type: 'joinWalls', wallId: pair[0], otherWallId: pair[1] })
  editorStore.select([{ kind: 'wall', id: pair[0] }])
}

function handleCanvasPress(point: Point, modifiers: PressModifiers): void {
  if (armedControlLinkSwitchId.value) {
    pickControlLinkTarget(point)
    return
  }
  if (splitArmedWallId.value !== null) {
    pickSplitPoint()
    return
  }
  // Placement tools first offer the click to edit-in-tool (spec E8): a click
  // on an existing element of the tool's own kind selects it instead of
  // placing a new one. The wall tool is the exception (spec S3a semantics).
  switch (activeTool.value) {
    case 'wall':
      wallTool.onClick(point)
      break
    case 'select':
      selectTool.onPointerDown(point, modifiers)
      break
    case 'door':
    case 'window':
      if (!toolSelection.trySelectForEdit(activeTool.value, point)) openingTool.onClick(point)
      break
    case 'stairs':
      if (!toolSelection.trySelectForEdit('stairs', point)) stairsTool.onPress(point)
      break
    case 'label':
      if (!toolSelection.trySelectForEdit('label', point)) placeLabel(point)
      break
    case 'dimension':
      // The second click always completes the pending dimension (spec S8),
      // even when it lands on an existing annotation.
      if (dimensionTool.isDrawing.value || !toolSelection.trySelectForEdit('dimension', point)) {
        dimensionTool.onClick(point)
      }
      break
    case 'device':
      if (!toolSelection.trySelectForEdit('device', point)) deviceTool.onClick(point)
      break
    case 'measure':
      // The tape measures from wherever it is clicked (spec S9): every click
      // belongs to the tool, and a guide under the cursor is not a target.
      tapeTool.onClick(point)
      break
    case 'wire':
      wireTool.onClick(point)
      break
    case 'calibrate':
      calibrateTool.onClick(point)
      break
    default:
      break
  }
}

function handleCanvasRelease(point: Point): void {
  if (activeTool.value === 'select') selectTool.onPointerUp(point)
  else if (activeTool.value === 'stairs') stairsTool.onRelease(point)
}

/** An interrupted duplicating drag leaves no copy (spec D3); anything else ends as on release. */
function handleCanvasCancel(point: Point): void {
  if (selectTool.isDuplicating.value) selectTool.handleKey('Escape')
  else handleCanvasRelease(point)
}

function handleCanvasDoubleClick(): void {
  if (activeTool.value === 'wall') wallTool.onDoubleClick()
}

function handleUpdateWall(wall: Wall): void {
  wallReferencePreview.value = null
  editorStore.mutate({ type: 'updateWall', wallId: wall.id, wall })
}

function handlePreviewWall(wall: Wall | null): void {
  wallReferencePreview.value = wall
}

function handleUpdateOpening(opening: Opening): void {
  editorStore.mutate({ type: 'updateOpening', openingId: opening.id, opening })
}

function handleUpdateStairs(stairs: Stairs): void {
  editorStore.mutate({ type: 'updateStairs', stairsId: stairs.id, stairs })
}

function handleUpdateLabel(label: Label): void {
  editorStore.mutate({ type: 'updateLabel', labelId: label.id, label })
}

function handleUpdateDimension(dimension: Dimension): void {
  editorStore.mutate({ type: 'updateDimension', dimensionId: dimension.id, dimension })
}

function handleUpdateDevice(device: Device): void {
  editorStore.mutate({ type: 'updateDevice', deviceId: device.id, device })
}

function handleBulkUpdateDevices(devices: Device[]): void {
  editorStore.beginTransaction()
  for (const device of devices) {
    editorStore.mutate({ type: 'updateDevice', deviceId: device.id, device })
  }
  editorStore.commitTransaction()
}

function handleUpdateWire(wire: Wire): void {
  editorStore.mutate({ type: 'updateWire', wireId: wire.id, wire })
}

function handleUpdateGuide(guide: Guide): void {
  editorStore.mutate({ type: 'updateGuide', guideId: guide.id, guide })
}

function handleArmControlLink(switchId: string): void {
  armedControlLinkSwitchId.value = armedControlLinkSwitchId.value === switchId ? null : switchId
}

function handleRemoveControlLink(linkId: string): void {
  editorStore.mutate({ type: 'removeControlLink', linkId })
}

function handleArmDevice(type: DeviceType): void {
  deviceArmedType.value = type
}

/** Merges a draft patch into the armed type's entry (spec E8/§6.1); a no-op with nothing armed. */
function handleUpdateDeviceDraft(patch: Partial<DeviceDraft>): void {
  const type = deviceArmedType.value
  if (!type) return
  const current = deviceDraftsByType.value[type] ?? EMPTY_DEVICE_DRAFT
  deviceDraftsByType.value[type] = { ...current, ...patch }
}

/** Returns to the device picker from the tool options — same effect as Esc. */
function handleChangeDevice(): void {
  deviceTool.handleKey('Escape')
}

function handleRecalibrate(): void {
  if (documentUnderlay.value) activeTool.value = 'calibrate'
}

function handleDeleteSelection(): void {
  editorStore.deleteSelection()
}

function toggleSnap(id: SnapToggleId): void {
  snapSettings[id].value = !snapSettings[id].value
}

function cycleScrollMode(): void {
  scrollMode.value = nextScrollMode(scrollMode.value)
}

/**
 * Frames the plan's real content (spec E5). Measured on demand rather than as
 * a computed: the bounds walk every element, and the document identity changes
 * on every pan frame.
 */
function handleZoomFit(): void {
  const document = planDocument.value
  const size = underlayImageSize.value
  const bounds = document
    ? planContentBounds(
        document,
        size ? { pixelWidth: size.width, pixelHeight: size.height } : null,
      )
    : null
  canvas.value?.fitTo(
    bounds
      ? {
          x: bounds.minX,
          y: bounds.minY,
          width: bounds.maxX - bounds.minX,
          height: bounds.maxY - bounds.minY,
        }
      : null,
    FIT_CHROME_INSETS,
  )
}

function handleReveal(point: Point): void {
  canvas.value?.reveal(point, FIT_CHROME_INSETS)
}

function handleHistoryKey(event: KeyboardEvent): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return false
  const key = event.key.toLowerCase()
  if (key === 'z') {
    if (event.shiftKey) editorStore.redo()
    else editorStore.undo()
    return true
  }
  if (key === 'y' && !event.shiftKey) {
    editorStore.redo()
    return true
  }
  return false
}

function handleDeleteKey(event: KeyboardEvent): boolean {
  if (event.key !== 'Delete' && event.key !== 'Backspace') return false
  // A Backspace held to clear a typed length must not go on to the selection.
  if (event.key === 'Backspace' && event.repeat) return false
  if (editorStore.selection.size === 0) return false
  editorStore.deleteSelection()
  return true
}

/**
 * K arms (or cancels) picking a split point on the sole selected wall; J joins
 * the two selected walls (spec S3). Free letters under Select in every mode, so
 * they shadow no tool or mode letter (E10).
 */
function handleWallEditKey(event: KeyboardEvent): boolean {
  if (event.shiftKey || selectTool.isDragging.value) return false
  const key = event.key.toLowerCase()
  if (
    key === WALL_ACTION_KEYS.split &&
    (soleSelectedWallId.value !== null || splitArmedWallId.value !== null)
  ) {
    toggleSplitPick()
    return true
  }
  if (key === WALL_ACTION_KEYS.join && joinPair.value !== null) {
    joinSelectedWalls()
    return true
  }
  return false
}

function handleSelectToolKey(event: KeyboardEvent): boolean {
  if (selectTool.handleKey(event.key)) return true
  if (handleWallEditKey(event)) return true
  if (!selectTool.isDragging.value && handleDeleteKey(event)) return true
  const nudge = ARROW_NUDGES[event.key]
  if (nudge) return selectTool.nudge(nudge.dx, nudge.dy, event.shiftKey)
  return false
}

/**
 * Digits 1–9 make circuit N active while the Wire tool is armed (spec W1),
 * echoed by the status bar's circuit chip. A digit past the end of the list is
 * still consumed — the wire tool has no other reading for it — with a notice
 * saying there is nothing there.
 */
function handleWireCircuitDigit(key: string): boolean {
  if (!CIRCUIT_DIGIT_KEY.test(key)) return false
  const circuit = documentCircuits.value[Number(key) - 1]
  if (!circuit) {
    showStatusNotice(`No circuit ${key}`)
    return true
  }
  editorStore.setActiveCircuit(circuit.id)
  showStatusNotice(`Active circuit — ${circuit.name}`)
  return true
}

/**
 * Esc ladder with a tool armed (specs E4/E8): the tool first cancels its
 * in-progress action, then the first free Esc clears the selection back to
 * pure placement, and only after that Esc falls through to the tool's mode
 * fallback (disarm the device type, return to select).
 *
 * Delete/Backspace removes the selection under any tool (spec E4), but only
 * once the tool declined the key — typed-length buffers keep their Backspace.
 */
function handleActiveToolKey(event: KeyboardEvent): boolean {
  if (routeToolKey(event)) return true
  return activeTool.value !== 'select' && handleDeleteKey(event)
}

function routeToolKey(event: KeyboardEvent): boolean {
  switch (activeTool.value) {
    case 'wall':
      if (wallTool.handleKey(event.key)) return true
      return event.key === 'Escape' && toolSelection.clearOnEscape()
    case 'select':
      return handleSelectToolKey(event)
    case 'door':
    case 'window':
      if (openingTool.handleKey(event.key)) return true
      return event.key === 'Escape' && toolSelection.clearOnEscape()
    case 'label':
      return event.key === 'Escape' && toolSelection.clearOnEscape()
    case 'stairs':
      if (stairsTool.handleKey(event.key)) return true
      return event.key === 'Escape' && toolSelection.clearOnEscape()
    case 'dimension':
      if (dimensionTool.handleKey(event.key)) return true
      return event.key === 'Escape' && toolSelection.clearOnEscape()
    case 'measure':
      if (tapeTool.handleKey(event.key)) return true
      return event.key === 'Escape' && toolSelection.clearOnEscape()
    case 'device':
      if (event.key === 'Escape' && toolSelection.clearOnEscape()) return true
      if (deviceTool.handleKey(event.key)) return true
      if (event.key === 'Escape') {
        activeTool.value = 'select'
        return true
      }
      return false
    case 'wire':
      if (handleWireCircuitDigit(event.key)) return true
      if (wireTool.handleKey(event.key)) return true
      if (event.key === 'Escape') {
        activeTool.value = 'select'
        return true
      }
      return false
    case 'calibrate':
      return calibrateTool.handleKey(event.key)
    default:
      return false
  }
}

/** Clipboard shortcuts for devices (spec D3): Ctrl/Cmd+C / +V / +D. */
function handleClipboardKey(event: KeyboardEvent): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false
  const key = event.key.toLowerCase()
  // Adding devices would close the live drag's undo step under it.
  if ((key === 'v' || key === 'd') && selectTool.isDragging.value) return true
  if (key === 'c') {
    editorStore.copySelection()
    return true
  }
  if (key === 'v') {
    if (layersStore.devicesLocked) {
      showStatusNotice('Devices are locked')
      return true
    }
    editorStore.pasteClipboard()
    return true
  }
  if (key === 'd') {
    editorStore.duplicateSelection()
    return true
  }
  return false
}

function onWindowKeyDown(event: KeyboardEvent): void {
  if (isTypingTarget(event.target)) return
  // The open menu handles its own keys, Esc included.
  if (segmentMenu.value) return
  if (event.key === '?') {
    showShortcuts.value = !showShortcuts.value
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if (event.key === 'Escape' && editorStore.wireChoiceNeeded) {
    editorStore.cancelWireChoice()
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if (event.key === 'Escape' && armedControlLinkSwitchId.value) {
    armedControlLinkSwitchId.value = null
    event.preventDefault()
    event.stopPropagation()
    return
  }
  // A length typed for the active segment goes first (S3b), then the pick.
  if (event.key === 'Escape' && splitArmedWallId.value !== null && selectInputBuffer.value === '') {
    splitPick.disarm()
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if (handleHistoryKey(event)) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if (handleClipboardKey(event)) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  // Ctrl may still be held from a duplicating drag (spec D3), which Esc cancels.
  const cancelsDrag = event.key === 'Escape' && selectTool.isDragging.value
  if ((event.ctrlKey || event.metaKey) && !cancelsDrag) return
  if (event.altKey && event.key !== 'Alt') return
  if (handleActiveToolKey(event)) {
    event.preventDefault()
    event.stopPropagation()
  }
}

function onWindowKeyUp(event: KeyboardEvent): void {
  if (event.key === 'Alt') setAltEverywhere(false)
}

function onWindowBlur(): void {
  setAltEverywhere(false)
}

function setAltEverywhere(held: boolean): void {
  wallTool.setAlt(held)
  selectTool.setAlt(held)
  stairsTool.setAlt(held)
  dimensionTool.setAlt(held)
  tapeTool.setAlt(held)
}

useToolShortcuts(
  TOOLS,
  (id) => {
    activeTool.value = id
  },
  {
    modes: MODES,
    activeMode,
    onSelectMode: setMode,
    suppress: (event) =>
      (activeTool.value === 'wall' &&
        (wallDrawing.value || wallInputBuffer.value !== '') &&
        isBufferKey(event.key)) ||
      ((activeTool.value === 'door' || activeTool.value === 'window') &&
        (openingTool.preview.value !== null || openingInputBuffer.value !== '') &&
        isBufferKey(event.key)) ||
      (activeTool.value === 'stairs' &&
        (stairsTool.isDrawing.value || stairsInputBuffer.value !== '') &&
        isBufferKey(event.key)) ||
      (activeTool.value === 'select' &&
        (selectTool.isDragging.value || selectInputBuffer.value !== '') &&
        isBufferKey(event.key)) ||
      (activeTool.value === 'measure' &&
        (tapeTool.isMeasuring.value || tapeTool.inputBuffer.value !== '') &&
        isBufferKey(event.key)) ||
      (activeTool.value === 'calibrate' &&
        calibrateTool.isAwaitingLength.value &&
        isBufferKey(event.key)) ||
      (activeTool.value === 'device' && deviceArmedType.value !== null && isBufferKey(event.key)),
  },
)

onMounted(() => {
  void load()
  // Capture phase so the active tool sees keys before the canvas pan handler
  // and the tool shortcuts, and can claim them with stopPropagation.
  window.addEventListener('keydown', onWindowKeyDown, true)
  window.addEventListener('keyup', onWindowKeyUp)
  window.addEventListener('blur', onWindowBlur)
})

watch(planId, (id, previous) => {
  if (id && id !== previous) void load()
})

// The split pick belongs to the wall the Inspector shows under Select: it ends
// as soon as that is no longer the sole selection.
watch([soleSelectedWallId, activeTool], ([wallId, tool]) => {
  if (splitArmedWallId.value === null) return
  if (tool !== 'select' || wallId !== splitArmedWallId.value) splitPick.disarm()
})

// Locking a layer (E7) pulls the armed tool back to Select when that tool
// writes to it, and the same net catches every other way of arming one.
watch(
  [activeTool, () => layersStore.isToolLocked(activeTool.value)],
  ([tool, locked]) => {
    if (!locked) return
    const name = TOOLS.find((candidate) => candidate.id === tool)?.name ?? 'This tool'
    activeTool.value = 'select'
    showStatusNotice(`${name} is unavailable — its layer is locked`)
  },
  { flush: 'sync' },
)

// A hidden or locked layer's elements are not selectable (spec E7): whatever
// the layers flags make inert drops out of the selection the moment they flip.
watch(
  [
    () => editorStore.selection,
    () => layersStore.structureVisible,
    () => layersStore.devicesVisible,
    () => layersStore.annotationsVisible,
    () => layersStore.guidesVisible,
    () => layersStore.structureLocked,
    () => layersStore.devicesLocked,
    () => layersStore.annotationsLocked,
    () => layersStore.guidesLocked,
  ],
  () => {
    const kept = [...editorStore.selection.values()].filter((entry) =>
      layersStore.isElementKindEditable(entry.kind),
    )
    if (kept.length !== editorStore.selection.size) editorStore.select(kept, 'replace')
    // An armed control link would otherwise still write to the device layer.
    if (!layersStore.isElementKindEditable('device')) armedControlLinkSwitchId.value = null
  },
  { flush: 'sync' },
)

// A device hidden with its circuits (spec C6) goes the same way. Its circuits
// come from its wires, so an edit or an undo can hide it too, and one made of
// several commands can hide it only between two of them: this watcher is not
// sync, so that it sees the finished edit.
watch([() => editorStore.selection, circuitHiddenDeviceIds], ([selection, hidden]) => {
  const kept = [...selection.values()].filter(
    (entry) => entry.kind !== 'device' || !hidden.has(entry.id),
  )
  if (kept.length !== selection.size) editorStore.select(kept, 'replace')
  const armedSwitchId = armedControlLinkSwitchId.value
  if (armedSwitchId !== null && hidden.has(armedSwitchId)) armedControlLinkSwitchId.value = null
})

// The menu does not come back with the next active segment once its own is gone.
watch(segmentMenu, (menu) => {
  if (!menu) closeSegmentMenu()
})

watch(activeTool, (tool, previous) => {
  closeSegmentMenu()
  if (tool === 'wall' && previous !== 'wall') wallTool.arm()
  if (previous === 'wall' && tool !== 'wall') wallTool.deactivate()
  if (previous === 'select' && tool !== 'select') selectTool.deactivate()
  if ((previous === 'door' || previous === 'window') && tool !== 'door' && tool !== 'window') {
    openingTool.deactivate()
  }
  if (previous === 'stairs' && tool !== 'stairs') stairsTool.deactivate()
  if (previous === 'dimension' && tool !== 'dimension') dimensionTool.deactivate()
  if (previous === 'measure' && tool !== 'measure') tapeTool.deactivate()
  if (previous === 'device' && tool !== 'device') {
    deviceTool.deactivate()
    deviceArmedType.value = null
  }
  if (tool === 'device' && previous !== 'device') {
    deviceArmedType.value = armedDeviceTypeFor(documentDevices.value, deviceMruStore.recent)
  }
  if (previous === 'wire' && tool !== 'wire') wireTool.deactivate()
  if (previous === 'calibrate' && tool !== 'calibrate') calibrateTool.deactivate()
  // A tool armed from outside its mode pulls the mode along (spec E10) — e.g.
  // the underlay inspector's Recalibrate button arming Calibrate while
  // Electrical is active. A follow, not a user switch: the selection stands.
  const definition = TOOLS.find((candidate) => candidate.id === tool)
  if (definition && !definition.modes.includes(activeMode.value)) {
    activeMode.value = modeForTool(tool)
  }
  // Persist the tool choice into the document (spec P4). Like the viewport,
  // it rides the debounced autosave and never enters the undo history.
  if (planDocument.value && planDocument.value.active_tool !== tool) {
    editorStore.mutate({ type: 'setActiveTool', toolId: tool })
  }
})

// Persist the mode alongside the tool (spec P4/E10): same debounced autosave,
// same absence from the undo history.
watch(activeMode, (mode) => {
  if (planDocument.value && planDocument.value.active_mode !== mode) {
    editorStore.mutate({ type: 'setActiveMode', modeId: mode })
  }
})

// A dismissal covers the failure the user read, never the next one: any change
// of state or message is something they have not been told yet.
watch([saveState, saveError], () => {
  saveErrorDismissed.value = false
})

watch(outsideChange, (state) => {
  if (outsideChangeNoticeTimer) clearTimeout(outsideChangeNoticeTimer)
  outsideChangeNoticeTimer = null
  if (state !== 'reloaded') return
  outsideChangeNoticeTimer = setTimeout(() => {
    outsideChangeNoticeTimer = null
    editorStore.dismissOutsideChange()
  }, OUTSIDE_CHANGE_NOTICE_MS)
})

// The first pending wall vertex or an underlay import retires the empty-state
// hint for good (spec E9) — undoing back to an empty plan won't resurrect it.
watch(wallDrawing, (drawing) => {
  if (drawing) emptyStateDismissed.value = true
})

watch(documentUnderlay, (underlay) => {
  if (underlay) emptyStateDismissed.value = true
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeyDown, true)
  window.removeEventListener('keyup', onWindowKeyUp)
  window.removeEventListener('blur', onWindowBlur)
  if (statusNoticeTimer) clearTimeout(statusNoticeTimer)
  if (outsideChangeNoticeTimer) clearTimeout(outsideChangeNoticeTimer)
  void editorStore.flushPendingSave()
})
</script>

<template>
  <div class="bg-canvas text-ink flex h-screen flex-col overflow-hidden">
    <EditorTopBar
      :plan-name="plan?.name ?? 'Untitled'"
      :save-state="saveState"
      :save-error="saveError"
      :save-paused="outsideChange === 'conflict'"
      :zoom-percent="zoomPercent"
      :can-undo="editorStore.canUndo"
      :can-redo="editorStore.canRedo"
      @rename="handleRename"
      @undo="editorStore.undo()"
      @redo="editorStore.redo()"
      @zoom-fit="handleZoomFit"
      @zoom-reset="canvas?.zoomTo100()"
      @export="showExportDialog = true"
    >
      <OutsideChangeNotice
        :state="outsideChange"
        :busy="outsideChangeBusy"
        :error="outsideChangeError ?? outsideCheckError"
        @load="handleOutsideChangeChoice('load')"
        @keep="handleOutsideChangeChoice('keep')"
      />
    </EditorTopBar>

    <!-- The canvas is full-bleed; the rail and side panel float OVER it
         (spec §6.1), so zoom-to-fit compensates via FIT_CHROME_INSETS. -->
    <div class="relative min-h-0 flex-1">
      <!-- Floats over the canvas, below the mode switcher, so it never
           pushes the editor down. -->
      <div
        v-if="showSaveErrorNotice"
        role="alert"
        class="border-danger/30 bg-danger-soft text-danger shadow-panel absolute top-20 left-1/2 z-20 flex w-max max-w-[min(36rem,calc(100%-2rem))] -translate-x-1/2 items-center gap-2 rounded-md border px-3 py-2 text-xs"
      >
        <TriangleAlert :size="14" class="shrink-0" aria-hidden="true" />
        <p class="min-w-0 flex-1">
          <strong class="font-semibold">Autosave failed.</strong>
          {{ saveError ?? 'The plan could not be saved.' }}
        </p>
        <button
          type="button"
          class="hover:bg-danger/10 shrink-0 rounded p-1 transition-colors"
          aria-label="Dismiss the autosave warning"
          @click="saveErrorDismissed = true"
        >
          <X :size="14" aria-hidden="true" />
        </button>
      </div>

      <main class="absolute inset-0" aria-label="Canvas">
        <ViewportCanvas
          v-if="loadState.status === 'ready' && initialViewport"
          ref="canvas"
          :initial-viewport="initialViewport"
          :scroll-mode="scrollMode"
          :grid-size-in="gridSizeIn"
          :duplicating="selectTool.isDuplicating.value"
          @viewport-change="handleViewportChange"
          @cursor-move="handleCursorMove"
          @canvas-press="handleCanvasPress"
          @canvas-release="handleCanvasRelease"
          @canvas-cancel="handleCanvasCancel"
          @canvas-double-click="handleCanvasDoubleClick"
          @canvas-context-menu="handleCanvasContextMenu"
        >
          <template #underlay="{ hairline }">
            <UnderlayLayer :hairline="hairline" :href="underlayHref" :size="underlayImageSize" />
          </template>
          <template #default="{ hairline }">
            <!-- Structure dims behind the electrical layout (spec E10); the
                 dimming is visual only — hit testing is untouched. -->
            <g :opacity="structureOpacity">
              <StairsLayer
                :hairline="hairline"
                :preview="stairsPreview"
                :preview-length-label="stairsTool.lengthLabel.value"
              />
              <WallsLayer :hairline="hairline" :preview-wall="wallReferencePreview" />
              <OpeningsLayer :hairline="hairline" :preview="openingPreview" />
            </g>
            <ControlLinksLayer
              :hairline="hairline"
              :hovered-device-id="hoveredLinkedDeviceId"
              :armed-center="controlLinkArmedCenter"
              :cursor="cursorWorld"
            />
            <WiresLayer
              :hairline="hairline"
              :preview="wirePreview"
              :hover-center="wireHoverCenter"
              :source-center="wireSourceCenter"
            />
            <DevicesLayer
              :hairline="hairline"
              :glyph-scale="deviceGlyphScale"
              :preview="devicePreview"
              :highlight-device-ids="isolationHighlightIds"
              :membership="circuitMembership"
            />
            <GuidesLayer :hairline="hairline" />
            <LabelsLayer :hairline="hairline" />
            <DimensionsLayer :hairline="hairline" :preview="dimensionPreview" />
            <AlignmentGuidesOverlay
              :guides="alignmentGuidesView?.guides ?? []"
              :point="alignmentGuidesView?.point ?? null"
              :hairline="hairline"
            />
            <WallToolOverlay
              v-if="activeTool === 'wall' && wallPreview"
              :preview="wallPreview"
              :hairline="hairline"
              @cycle-chip="wallTool.cycleChipAnchor"
            />
            <!-- Select-tool affordances only: with a placement tool armed the
                 layers still tint the selection, but no drag handles render,
                 so placement clicks always win (spec E8). -->
            <SelectionOverlay
              v-if="activeTool === 'select'"
              :preview="selectPreview"
              :flashes="overlayFlashes"
              :hairline="hairline"
            />
            <WallSplitOverlay v-if="splitTarget" :target="splitTarget" :hairline="hairline" />
            <CalibrateOverlay
              v-if="activeTool === 'calibrate' && activeCalibratePreview"
              :preview="activeCalibratePreview"
              :hairline="hairline"
            />
            <DeviceToolOverlay
              v-if="activeTool === 'device'"
              :chips="deviceChips"
              :hairline="hairline"
            />
            <TapeToolOverlay
              v-if="activeTool === 'measure' && tapePreview"
              :preview="tapePreview"
              :hairline="hairline"
            />
          </template>
        </ViewportCanvas>
        <div
          v-else-if="loadState.status === 'loading'"
          class="text-ink-muted flex h-full items-center justify-center text-sm"
        >
          Loading plan…
        </div>
        <div
          v-else-if="loadState.status === 'error'"
          class="flex h-full flex-col items-center justify-center gap-3"
          role="alert"
        >
          <p class="text-danger text-sm">{{ loadState.message }}</p>
          <button
            type="button"
            class="bg-accent hover:bg-accent-strong rounded-md px-3 py-1.5 text-sm font-medium text-white transition-colors"
            @click="load"
          >
            Retry
          </button>
        </div>

        <ModeSwitcher
          class="absolute top-9 left-1/2 z-10 -translate-x-1/2"
          :active-mode="activeMode"
          @select="setMode"
        />

        <WireDeleteChoice
          v-if="editorStore.wireChoiceNeeded"
          :wall-count="editorStore.selectedWallIds.size"
          :device-count="editorStore.devicesAtRiskCount"
          :wire-count="editorStore.wiresAtRiskCount"
          @reconnect="editorStore.deleteSelection('reconnect')"
          @delete-wires="editorStore.deleteSelection('delete')"
          @cancel="editorStore.cancelWireChoice()"
        />

        <EditorEmptyState v-if="showEmptyState" @start-drawing="emptyStateDismissed = true" />

        <p
          v-if="pageError"
          role="alert"
          class="bg-danger-soft text-danger absolute top-2 left-1/2 -translate-x-1/2 rounded-md px-3 py-1.5 text-xs shadow-panel"
        >
          {{ pageError }}
        </p>
      </main>

      <!-- The chrome floats inside the 24px ruler frame (top-6/left-6), so
           the rulers stay readable at the true canvas edges. -->
      <ToolRail
        class="absolute top-6 left-6 z-10"
        :tools="railTools"
        :active-tool="activeTool"
        :locked-tools="lockedToolIds"
        @select="activeTool = $event"
      />

      <EditorSidePanel
        class="absolute top-6 right-0 z-10"
        :active-tool="activeTool"
        :active-mode="activeMode"
        :plan-name="plan?.name ?? 'Untitled'"
        :plan-description="plan?.description ?? ''"
        :display-precision-in="documentDisplayPrecisionIn"
        :wall-thickness-presets-in="thicknessPresetsIn"
        :wall-thickness-in="wallThicknessIn"
        :wall-reference="wallReference"
        :wall-color="wallColorOverride"
        :opening-width-in="openingWidthIn"
        :opening-width-presets-in="openingWidthPresetsIn"
        :opening-style="openingStyle"
        :opening-hinge="openingHinge"
        :opening-swing="openingSwing"
        :stairs-width-in="stairsWidthIn"
        :stairs-width-presets-in="stairsWidthPresetsIn"
        :stairs-direction="stairsDirection"
        :walls="documentWalls"
        :selected-walls="selectedWalls"
        :selected-openings="selectedOpenings"
        :selected-stairs="selectedStairs"
        :selected-labels="selectedLabels"
        :selected-dimensions="selectedDimensions"
        :selected-devices="selectedDevices"
        :selected-wires="selectedWires"
        :selected-guides="selectedGuides"
        :all-devices="documentDevices"
        :circuits="documentCircuits"
        :control-links="documentControlLinks"
        :armed-control-link-switch-id="armedControlLinkSwitchId"
        :selected-underlay="editorStore.selectedUnderlay"
        :underlay-image-size="underlayImageSize"
        :device-armed-type="deviceArmedType"
        :device-draft="armedDeviceDraft"
        :catalog-defaults="catalogDefaults"
        :split-armed="splitArmedWallId !== null"
        :split-refusal="splitTarget?.refusal ?? null"
        :segment-refusal="segmentRefusal"
        :join-offer="joinOffer"
        @rename="handleRename"
        @update-description="handleUpdateDescription"
        @set-thickness-presets="handleSetThicknessPresets"
        @set-display-precision="handleSetDisplayPrecision"
        @set-wall-thickness="wallTool.setThickness($event)"
        @set-wall-reference="wallTool.setReference($event)"
        @set-wall-color="wallTool.setColor($event)"
        @set-opening-width="openingTool.setWidth($event)"
        @set-opening-style="openingTool.setStyle($event)"
        @set-opening-hinge="openingTool.setHinge($event)"
        @set-opening-swing="openingTool.setSwing($event)"
        @add-opening-width-preset="handleAddOpeningWidthPreset"
        @set-stairs-width="stairsTool.setWidth($event)"
        @set-stairs-direction="stairsTool.setDirection($event)"
        @add-stairs-width-preset="handleAddStairsWidthPreset"
        @update-wall="handleUpdateWall"
        @preview-wall="handlePreviewWall"
        @update-opening="handleUpdateOpening"
        @update-stairs="handleUpdateStairs"
        @update-label="handleUpdateLabel"
        @update-dimension="handleUpdateDimension"
        @update-device="handleUpdateDevice"
        @bulk-update-devices="handleBulkUpdateDevices"
        @update-wire="handleUpdateWire"
        @update-guide="handleUpdateGuide"
        @arm-control-link="handleArmControlLink"
        @remove-control-link="handleRemoveControlLink"
        @arm-device="handleArmDevice"
        @update-device-draft="handleUpdateDeviceDraft"
        @change-device="handleChangeDevice"
        @recalibrate="handleRecalibrate"
        @reveal="handleReveal"
        @export="showExportDialog = true"
        @delete-selection="handleDeleteSelection"
        @segment-refusal="reportSegmentEdit"
        @arm-split="toggleSplitPick"
        @split-at-vertex="handleSplitAtVertex"
        @preview-split-vertex="handlePreviewSplitVertex"
        @join-walls="joinSelectedWalls"
      />
    </div>

    <EditorStatusBar
      :cursor="cursorWorld"
      :zoom-percent="zoomPercent"
      :snap-grid="snapGrid"
      :snap-angle="snapAngle"
      :snap-walls="snapWalls"
      :scroll-mode="scrollMode"
      :wall-reference="activeTool === 'wall' ? wallReference : null"
      :input-buffer="statusInputBuffer"
      :input-label="statusInputLabel"
      :notice="statusNotice ?? wireHoverNotice"
      :active-circuit-name="activeTool === 'wire' ? (activeCircuit?.name ?? null) : null"
      :active-circuit-color="activeTool === 'wire' ? (activeCircuit?.color ?? null) : null"
      :warning-count="warningCount"
      :clamped-count="editorStore.clampedAttachments.length"
      :device-size="deviceDisplaySize.size.value"
      :can-increase-device-size="deviceDisplaySize.canIncrease.value"
      :can-decrease-device-size="deviceDisplaySize.canDecrease.value"
      @toggle-snap="toggleSnap"
      @increase-device-size="deviceDisplaySize.increase()"
      @decrease-device-size="deviceDisplaySize.decrease()"
      @reset-device-size="deviceDisplaySize.reset()"
      @cycle-scroll-mode="cycleScrollMode"
      @show-shortcuts="showShortcuts = true"
      @open-circuits="setMode('electrical')"
      @open-clamped="showClampedAttachments"
    />

    <ExportDialog
      v-if="showExportDialog && planDocument"
      :plan-name="plan?.name ?? 'Untitled'"
      :document="planDocument"
      :circuits="documentCircuits"
      :underlay-image-size="underlayImageSize"
      :visible-circuit-ids="visibleCircuitIds"
      @close="showExportDialog = false"
    />

    <WallSegmentMenu
      v-if="segmentMenu"
      :key="`${segmentMenu.wall.id}:${segmentMenu.segmentIndex}:${segmentMenu.at.x}:${segmentMenu.at.y}`"
      :wall="segmentMenu.wall"
      :segment-index="segmentMenu.segmentIndex"
      :x="segmentMenu.at.x"
      :y="segmentMenu.at.y"
      @update-wall="handleUpdateWall"
      @close="closeSegmentMenu"
    />

    <ShortcutOverlay v-if="showShortcuts" @close="showShortcuts = false" />
  </div>
</template>
