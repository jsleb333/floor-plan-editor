import { computed, ref, shallowRef, watch } from 'vue'
import type { ComputedRef, Ref, ShallowRef } from 'vue'

import type { EditorCommand } from '@/engine/commands'
import { copyDevice } from '@/engine/deviceCopy'
import { placeDimensionEnd } from '@/engine/dimensionEnds'
import type { DimensionEndIndex } from '@/engine/dimensionEnds'
import { editSegmentLength, lockedSegmentRefusal } from '@/engine/wallSegments'
import type { SegmentEditRefusal } from '@/engine/wallSegments'
import { UNDERLAY_ELEMENT_ID } from '@/stores/editor'
import type { ElementRef, SelectionMode } from '@/stores/editor'
import type {
  Device,
  Dimension,
  Label,
  Opening,
  Point,
  Stairs,
  Underlay,
  Wall,
  Wire,
} from '@/types/plan'
import {
  EPSILON,
  NEAR_FACE_ANCHORS,
  add,
  anchoredChips,
  boundsIntersect,
  boundsOfPoints,
  boundsOfRings,
  clampOpeningT,
  constrainedVertexOnLine,
  constrainedVertexPosition,
  cross,
  deviceWallGaps,
  deviceWorldPlacement,
  dimensionLayout,
  dimensionOffsetFor,
  distance,
  dot,
  hostContactAt,
  hostContactLine,
  hostOffsetGaps,
  hostOffsetT,
  isFoldedRing,
  refoldVertices,
  unfoldRing,
  labelBounds,
  lineIntersection,
  nextDimensionAnchor,
  normalize,
  openingWorldRect,
  parallelFaceGaps,
  perpendicular,
  pointInRings,
  projectDeviceOntoWalls,
  projectOntoWalls,
  projectPointOnPolyline,
  scale,
  stairsCorners,
  sub,
  wallOutline,
  wallSegmentSpan,
  wireEndpoint,
  wireHitDistance,
  sampleWirePoints,
  segmentCountOf,
} from '@/utils/geometry'
import type {
  Bounds,
  ChipAnchors,
  DeviceGaps,
  DimensionChip,
  GuideLine,
  HostContact,
  HostOffsetGaps,
  ParallelFaceGaps,
  ResolvedNetwork,
} from '@/utils/geometry'
import { roundPointToGrid, roundToGrid } from '@/utils/grid'
import {
  deviceAtPoint,
  dimensionAtPoint,
  labelAtPoint,
  openingAtPoint,
  stairsAtPoint,
} from '@/utils/hitTest'
import type { ImageSize } from '@/utils/imageSize'
import {
  normalizeDegrees,
  rotatedAboutCenter,
  underlayContains,
  underlayRotationHandleWorld,
  underlayToWorld,
} from '@/utils/underlay'
import { DEFAULT_DISPLAY_PRECISION_IN, formatFeetInches, parseFeetInches } from '@/utils/units'

import { dimensionEndFor } from './useDimensionTool'
import { SNAP_THRESHOLD_PX, gridSizeOf, useSnapping } from './useSnapping'
import type { SnapSettings } from './useSnapping'
import type { PressModifiers } from './useViewportGestures'
import { DIMENSION_ANCHOR_KEY, isBufferKey } from './useWallTool'

export type { DimensionChip } from '@/utils/geometry'

/** Pointer travel (screen px) before a press becomes a drag instead of a click. */
const DRAG_START_PX = 4
/** Capture radius (screen px) of a vertex grab handle. */
const HANDLE_RADIUS_PX = 6
/** Capture radius (screen px) for clicking a wire's Bézier curve (spec W2). */
const WIRE_HIT_PX = 6
/** Screen-px distance of the underlay rotation handle above the image's top edge. */
const ROTATION_HANDLE_OFFSET_PX = 24
/** Underlay rotation snap step (degrees) while angle snapping is on. */
const ROTATION_SNAP_DEG = 15
/** How long the locked-segment refusal highlight stays visible. */
const LOCK_FLASH_MS = 700
/** Arrow-key nudge steps (spec E4): 1", or 12" with Shift. */
const NUDGE_STEP_IN = 1
const NUDGE_BIG_STEP_IN = 12
/** Shared empty guide-line list, for hosts that pass no guides (or have them hidden). */
const NO_GUIDE_LINES: readonly GuideLine[] = []

/** What the editor store must provide; satisfied by `useEditorStore()`. */
export interface SelectToolStore {
  readonly selectedWallIds: ReadonlySet<string>
  readonly selection: ReadonlyMap<string, ElementRef>
  mutate(command: EditorCommand): void
  beginTransaction(): void
  commitTransaction(): void
  abortTransaction(): void
  select(refs: readonly ElementRef[], mode?: SelectionMode): void
  clearSelection(): void
  isSelected(elementRef: ElementRef): boolean
}

export interface UseSelectToolOptions {
  store: SelectToolStore
  /** Current walls of the document (reactive to every mutation). */
  walls: Ref<readonly Wall[]>
  /** Current openings of the document (reactive to every mutation). */
  openings: Ref<readonly Opening[]>
  /** Current stair runs of the document (reactive to every mutation). */
  stairs: Ref<readonly Stairs[]>
  /** Current labels of the document (reactive to every mutation). */
  labels: Ref<readonly Label[]>
  /** Current dimension annotations of the document (reactive to every mutation). */
  dimensions: Ref<readonly Dimension[]>
  /** Current electrical devices of the document (reactive to every mutation). */
  devices: Ref<readonly Device[]>
  /**
   * The devices drawn on the canvas, when some are hidden (spec C6/E7): only
   * these are clicked, band-selected and nudged. All of `devices` when omitted.
   */
  pickableDevices?: Ref<readonly Device[]>
  /** Current wires of the document (reactive to every mutation). */
  wires: Ref<readonly Wire[]>
  /** Whether a circuit's wires are visible; hidden wires are not hit-testable (spec C6). */
  isCircuitWiresVisible: (circuitId: string) => boolean
  /**
   * Whether elements of a kind can be interacted with — their layer is shown
   * and unlocked (spec E7). Hidden or locked elements are not hit-tested, not
   * band-selected and not nudged; every kind is interactive when omitted.
   */
  isKindEditable?: (kind: string) => boolean
  /**
   * The custom guides as world lines (spec S9), already resolved —
   * `editor.guideLines`.
   *
   * VISIBILITY is the caller's call, exactly as in `useSnapping`: a hidden
   * guide must not be clickable, so pass an EMPTY array (or omit the option)
   * whenever the layers toggle has guides off.
   */
  guideLines?: Ref<readonly GuideLine[]>
  /**
   * The resolved wall network, which makes wall faces and their corners
   * snappable for a dragged dimension end, and anchorable (spec S8). Without it
   * an end can only anchor to wall vertices and reference lines.
   */
  network?: Ref<ResolvedNetwork>
  /** Current tracing underlay of the document (reactive to every mutation). */
  underlay: Ref<Underlay | null>
  /** Natural pixel size of the loaded underlay image (null until loaded). */
  underlayImageSize: Ref<ImageSize | null>
  /** Current screen pixels per world inch, for pixel-based thresholds. */
  pixelsPerInch: Ref<number>
  /**
   * Scale the device pictograms are drawn at (spec D4 `deviceScreenScale`), so
   * a click hits a device where it is drawn; nominal size (1) when omitted.
   */
  deviceGlyphScale?: Ref<number>
  /** Shared snap toggles (grid / angle / walls). */
  snapSettings: SnapSettings
  /** Display precision for the drag dimension chips (spec §5.9 tier 2); 1/8" when omitted. */
  displayPrecisionIn?: Ref<number> | ComputedRef<number>
  /**
   * Told the outcome of a length typed for the active segment (spec S3b): why
   * it was refused, or null once applied. The host shows it and flashes the locks.
   */
  onSegmentEdit?: (refusal: SegmentEditRefusal | null) => void
}

/** The wall segment a typed length or the segment menu acts on (spec S3b). */
export interface ActiveSegment {
  wallId: string
  segmentIndex: number
}

/** Transient refusal highlight for locked segments (spec S3b). */
export interface LockFlash {
  wallId: string
  segments: number[]
}

/** Everything the selection overlay renders (spec E2/E6). */
export interface SelectToolPreview {
  band: Bounds | null
  handles: { wallId: string; vertexIndex: number; point: Point }[]
  /** Draggable control-point handles of the selected wire (spec W2). */
  wireHandles: { wireId: string; handleIndex: number; point: Point }[]
  /** Endpoint markers (device centres) of the selected wire (spec W2). */
  wireEndpoints: Point[]
  /**
   * Draggable end handles of the sole selected dimension (spec S8), each
   * saying whether that end follows a wall or is a free point.
   */
  dimensionHandles: {
    dimensionId: string
    end: DimensionEndIndex
    point: Point
    anchored: boolean
  }[]
  /** Drag-to-rotate handle of the selected, unlocked underlay (spec U3). */
  underlayRotationHandle: { anchor: Point; point: Point } | null
  chips: DimensionChip[]
  /** The active segment with the length typed for it so far, null when none is (spec S3b). */
  activeSegment: (ActiveSegment & { typed: string | null }) | null
  lockFlash: LockFlash | null
  dragging: boolean
}

export interface UseSelectToolReturn {
  preview: ComputedRef<SelectToolPreview>
  /**
   * The segment last pressed on the sole selected wall, or the only segment of
   * a one-segment wall (spec S3b). Session state: it never enters the document.
   */
  activeSegment: ComputedRef<ActiveSegment | null>
  inputBuffer: Ref<string>
  isDragging: ComputedRef<boolean>
  /** Whether the live drag moves copies of the pressed devices (spec D3). */
  isDuplicating: ComputedRef<boolean>
  onPointerDown: (world: Point, modifiers: PressModifiers) => void
  onPointerMove: (world: Point) => void
  onPointerUp: (world: Point) => void
  /**
   * Makes the wall segment a click there would hit active and its wall the
   * whole selection, for the segment menu (spec S3b). Returns false, changing
   * nothing, when that is not a wall or a drag is live.
   */
  activateSegmentAt: (world: Point) => boolean
  /**
   * Routes a key press to the tool; returns true when consumed. Handles
   * Escape (cancel drag / clear selection), Alt, Tab and the typed-dimension
   * buffer during segment drags, device slides and drags of a vertex standing
   * on a host wall; A cycles the active chip's anchor, but for a device's.
   * With nothing in progress, the buffer is the active segment's length (S3b).
   */
  handleKey: (key: string) => boolean
  setAlt: (held: boolean) => void
  /** Nudges the selection by one step as a single undo step; true when handled (spec E4). */
  nudge: (dx: number, dy: number, big: boolean) => boolean
  /** Flashes a locked-segment refusal (also used by refused length edits). */
  flashLock: (wallId: string, segments: number[]) => void
  /** Cancels any in-flight interaction and clears modifier state (on tool switch). */
  deactivate: () => void
}

type DragIntent =
  | { kind: 'none' }
  | { kind: 'band' }
  | { kind: 'vertex'; wallId: string; vertexIndex: number }
  | { kind: 'segment'; wallId: string; segmentIndex: number }
  | { kind: 'opening'; openingId: string }
  | { kind: 'dimension'; dimensionId: string }
  | { kind: 'dimensionEnd'; dimensionId: string; end: DimensionEndIndex }
  | { kind: 'device'; deviceId: string }
  | { kind: 'duplicate'; deviceIds: string[] }
  | { kind: 'wire'; wireId: string }
  | { kind: 'wireHandle'; wireId: string; handleIndex: number }
  | { kind: 'underlayRotate' }
  | { kind: 'body'; refs: ElementRef[] }

/** Originals of every translatable element captured when a body drag starts. */
interface BodyOriginals {
  walls: Map<string, Wall>
  stairs: Map<string, Stairs>
  labels: Map<string, Label>
  dimensions: Map<string, Dimension>
  /** Only free/ceiling (positioned) devices; attached ones move with their wall. */
  devices: Map<string, Device>
  underlay: Underlay | null
}

/** The copies a duplicating drag moves (spec D3), and what cancelling it goes back to. */
interface Duplication {
  copies: { source: Device; copyId: string }[]
  selectionBefore: ElementRef[]
}

type PointerState =
  | { mode: 'idle' }
  | { mode: 'pending'; intent: DragIntent; startWorld: Point; additive: boolean }
  | { mode: 'band'; anchor: Point; cursor: Point; additive: boolean }
  | {
      mode: 'vertexDrag'
      wallId: string
      vertexIndex: number
      original: Wall
      /** The host wall the vertex stood on when the drag started (spec S2a). */
      startHost: HostContact | null
    }
  | {
      mode: 'segmentDrag'
      wallId: string
      segmentIndex: number
      original: Wall
      startWorld: Point
      offsetIn: number
    }
  | { mode: 'openingSlide'; original: Opening }
  | {
      mode: 'deviceSlide'
      original: Device
      startWorld: Point
      duplication: Duplication | null
    }
  | { mode: 'dimensionOffset'; original: Dimension }
  | { mode: 'dimensionEndDrag'; original: Dimension; end: DimensionEndIndex }
  | { mode: 'wireDrag'; original: Wire; startWorld: Point }
  | { mode: 'wireHandleDrag'; original: Wire; handleIndex: number }
  | {
      mode: 'underlayRotate'
      original: Underlay
      size: ImageSize
      centre: Point
      startPointerDeg: number
    }
  | {
      mode: 'bodyDrag'
      originals: BodyOriginals
      startWorld: Point
      duplication: Duplication | null
    }

function wallRef(id: string): ElementRef {
  return { kind: 'wall', id }
}

function toGeometry(wall: Wall) {
  return {
    vertices: wall.vertices,
    thicknessIn: wall.thickness_in,
    reference: wall.reference,
    closed: wall.closed,
  }
}

function translateWall(wall: Wall, delta: Point): Wall {
  return { ...wall, vertices: wall.vertices.map((v) => add(v, delta)) }
}

function translateStairs(stairs: Stairs, delta: Point): Stairs {
  return { ...stairs, origin: add(stairs.origin, delta) }
}

function translateLabel(label: Label, delta: Point): Label {
  return { ...label, position: add(label.position, delta) }
}

/**
 * Translates the FREE ends of a dimension; an anchored end follows its wall
 * instead (spec S8), exactly as an attached device never translates on its own.
 */
function translateDimension(dimension: Dimension, delta: Point): Dimension {
  return {
    ...dimension,
    p1: dimension.anchor1 ? dimension.p1 : add(dimension.p1, delta),
    p2: dimension.anchor2 ? dimension.p2 : add(dimension.p2, delta),
  }
}

/** Translates a positioned (free/ceiling) device; attached devices never translate. */
function translateDevice(device: Device, delta: Point): Device {
  if (!device.position) return device
  return { ...device, position: add(device.position, delta) }
}

/** Whether two devices stand on the same spot of the plan. */
function samePlacement(a: Device, b: Device): boolean {
  if (a.attachment && b.attachment) {
    return (
      a.attachment.wall_id === b.attachment.wall_id &&
      a.attachment.segment_index === b.attachment.segment_index &&
      a.attachment.side === b.attachment.side &&
      Math.abs(a.attachment.t - b.attachment.t) <= EPSILON
    )
  }
  return a.position !== null && b.position !== null && distance(a.position, b.position) <= EPSILON
}

function emptyBodyOriginals(): BodyOriginals {
  return {
    walls: new Map(),
    stairs: new Map(),
    labels: new Map(),
    dimensions: new Map(),
    devices: new Map(),
    underlay: null,
  }
}

function translateUnderlay(underlay: Underlay, delta: Point): Underlay {
  return {
    ...underlay,
    transform: { ...underlay.transform, origin: add(underlay.transform.origin, delta) },
  }
}

/** Angle (degrees) of `point` about `centre` in screen orientation (y-down, like SVG rotate). */
function pointerAngleDeg(centre: Point, point: Point): number {
  return (Math.atan2(point.y - centre.y, point.x - centre.x) * 180) / Math.PI
}

/**
 * The vertices of a wall that take a handle: all of them, but for a wall ending
 * where it starts, whose two ends are one corner and share the first one's
 * handle (spec S3).
 */
function handleVertices(wall: Wall): Point[] {
  return isFoldedRing(wall) ? wall.vertices.slice(0, -1) : wall.vertices
}

/** The wall with the vertex of a handle moved, and the other end with it when they share one. */
function withHandleAt(wall: Wall, vertexIndex: number, position: Point): Wall {
  const last = wall.vertices.length - 1
  const bothEnds = isFoldedRing(wall) && vertexIndex === 0
  return {
    ...wall,
    vertices: wall.vertices.map((vertex, index) =>
      index === vertexIndex || (bothEnds && index === last) ? { ...position } : { ...vertex },
    ),
  }
}

/** The vertices before and after the one of a handle; `null` past the end of an open wall. */
function handleNeighbours(
  wall: Wall,
  vertexIndex: number,
): { prev: Point | null; next: Point | null } {
  const ring = wall.closed || isFoldedRing(wall)
  const vertices = handleVertices(wall)
  const n = vertices.length
  return {
    prev: vertexIndex > 0 || ring ? vertices[(vertexIndex - 1 + n) % n] : null,
    next: vertexIndex < n - 1 || ring ? vertices[(vertexIndex + 1) % n] : null,
  }
}

/** Segment indices adjacent to (touching) a vertex handle, respecting the wrap of a ring. */
function segmentsAtVertex(wall: Wall, vertexIndex: number): number[] {
  const n = wall.vertices.length
  const segmentCount = wall.closed ? n : n - 1
  const result: number[] = []
  const ring = wall.closed || isFoldedRing(wall)
  const before = ring ? (vertexIndex - 1 + segmentCount) % segmentCount : vertexIndex - 1
  if (before >= 0 && before < segmentCount) result.push(before)
  if (vertexIndex < segmentCount) result.push(vertexIndex)
  return [...new Set(result)]
}

/** Segment indices adjacent to segment k (the ones a segment drag stretches), across a ring's wrap. */
function segmentsAdjacentTo(wall: Wall, segmentIndex: number): number[] {
  const { closed, vertices } = unfoldRing(wall)
  const segmentCount = segmentCountOf(vertices.length, closed)
  const result: number[] = []
  for (const candidate of [segmentIndex - 1, segmentIndex + 1]) {
    const wrapped = closed ? (candidate + segmentCount) % segmentCount : candidate
    if (wrapped >= 0 && wrapped < segmentCount && wrapped !== segmentIndex) result.push(wrapped)
  }
  return [...new Set(result)]
}

/**
 * Select-tool interaction machine (specs E2/E4/S2a/S3/S3b): click and
 * shift-click selection, rubber-band selection, angle-preserving vertex
 * drags, parallel segment drags with temporary dimensions and typed exact
 * gaps, whole-selection body drags, Ctrl-drags that move copies of devices,
 * arrow-key nudges and locked-segment refusals. Every drag runs inside a store
 * transaction so it lands on the undo stack as a single step.
 *
 * Headless by design: all inputs are injected and interaction arrives via
 * methods, so the machine is testable without a DOM.
 */
export function useSelectTool(options: UseSelectToolOptions): UseSelectToolReturn {
  const {
    store,
    walls,
    openings,
    stairs,
    labels,
    dimensions,
    devices,
    wires,
    isCircuitWiresVisible,
    underlay,
    underlayImageSize,
    pixelsPerInch,
    snapSettings,
  } = options
  const isKindEditable = options.isKindEditable ?? (() => true)
  const pickableDevices = options.pickableDevices ?? devices
  const deviceGlyphScale = options.deviceGlyphScale ?? ref(1)
  const guideLines = options.guideLines ?? shallowRef(NO_GUIDE_LINES)
  const network = options.network

  const state: ShallowRef<PointerState> = shallowRef({ mode: 'idle' })
  const inputBuffer = ref('')
  const activeSide = ref<'left' | 'right'>('left')
  const chipAnchors = ref<ChipAnchors>(NEAR_FACE_ANCHORS)
  const altHeld = ref(false)
  const lockFlashState = shallowRef<LockFlash | null>(null)
  let lockFlashTimer: ReturnType<typeof setTimeout> | null = null
  let lastWorld: Point | null = null
  const pressedSegment = shallowRef<ActiveSegment | null>(null)

  const draggedWallId = computed(() =>
    state.value.mode === 'vertexDrag' ? state.value.wallId : null,
  )
  const snapping = useSnapping({
    walls: computed(() =>
      draggedWallId.value === null
        ? walls.value
        : walls.value.filter((wall) => wall.id !== draggedWallId.value),
    ),
    pixelsPerInch,
    settings: snapSettings,
    // Vertex drags resolve with `free` hardcoded off (Alt is folded in before
    // this call), so the S1e guides would ignore Alt here; they stay a
    // drawing-tool affordance for now (spec S1e).
    anchorGuides: false,
  })

  /**
   * Snap engine for a dragged dimension end (spec S8): unlike vertex drags it
   * sees wall surfaces and guides, since those are what a dimension measures.
   */
  const endSnapping = useSnapping({
    walls,
    network,
    guideLines,
    pixelsPerInch,
    settings: snapSettings,
    anchorGuides: false,
  })

  const isDragging = computed(
    () =>
      state.value.mode === 'vertexDrag' ||
      state.value.mode === 'segmentDrag' ||
      state.value.mode === 'openingSlide' ||
      state.value.mode === 'deviceSlide' ||
      state.value.mode === 'dimensionOffset' ||
      state.value.mode === 'dimensionEndDrag' ||
      state.value.mode === 'wireDrag' ||
      state.value.mode === 'wireHandleDrag' ||
      state.value.mode === 'underlayRotate' ||
      state.value.mode === 'bodyDrag',
  )

  const isDuplicating = computed(() => duplicationOf(state.value) !== null)

  const soleSelectedWall = computed<Wall | null>(() => {
    if (store.selection.size !== 1 || !isKindEditable('wall')) return null
    const [entry] = store.selection.values()
    return entry.kind === 'wall' ? wallById(entry.id) : null
  })

  /**
   * What the pressed segment's index means something for: it changes with the
   * selection, and when the wall gains or loses segments, or a loop opens
   * (which renumbers them).
   */
  const segmentNumbering = computed(() => {
    const wall = soleSelectedWall.value
    return wall && `${wall.id}:${wall.closed}:${wall.vertices.length}`
  })

  const activeSegment = computed<ActiveSegment | null>(() => {
    const wall = soleSelectedWall.value
    if (!wall) return null
    if (pressedSegment.value?.wallId === wall.id) return pressedSegment.value
    return segmentCountOf(wall.vertices.length, wall.closed) === 1
      ? { wallId: wall.id, segmentIndex: 0 }
      : null
  })

  // Sync, so that no key can reach a segment the edit just renumbered.
  watch(segmentNumbering, resetActiveSegment, { flush: 'sync' })

  function resetActiveSegment(): void {
    pressedSegment.value = null
    // The buffer of a live drag is its typed gap, which is the drag's to clear.
    if (!isDragging.value) inputBuffer.value = ''
  }

  function duplicationOf(current: PointerState): Duplication | null {
    return current.mode === 'deviceSlide' || current.mode === 'bodyDrag'
      ? current.duplication
      : null
  }

  function thresholdIn(pixels: number): number {
    return pixels / Math.max(pixelsPerInch.value, Number.EPSILON)
  }

  function wallById(id: string): Wall | null {
    return walls.value.find((wall) => wall.id === id) ?? null
  }

  function openingById(id: string): Opening | null {
    return openings.value.find((opening) => opening.id === id) ?? null
  }

  function dimensionById(id: string): Dimension | null {
    return dimensions.value.find((dimension) => dimension.id === id) ?? null
  }

  function deviceById(id: string): Device | null {
    return devices.value.find((device) => device.id === id) ?? null
  }

  function wireById(id: string): Wire | null {
    return wires.value.find((wire) => wire.id === id) ?? null
  }

  function deviceCenter(deviceId: string): Point | null {
    return wireEndpoint(
      devices.value.find((device) => device.id === deviceId),
      walls.value,
    )
  }

  /** Live endpoint centres of a wire (its devices), or nulls when unresolved. */
  function wireEndpointsOf(wire: Wire): { from: Point | null; to: Point | null } {
    return { from: deviceCenter(wire.from_device_id), to: deviceCenter(wire.to_device_id) }
  }

  /** The nearest wire under the cursor within the hit radius; hidden wires are skipped (spec C6). */
  function wireAtPoint(point: Point): Wire | null {
    if (!isKindEditable('wire')) return null
    const tolerance = thresholdIn(WIRE_HIT_PX)
    let best: Wire | null = null
    let bestDistance = tolerance
    const list = wires.value
    for (let i = list.length - 1; i >= 0; i--) {
      const wire = list[i]
      if (!isCircuitWiresVisible(wire.circuit_id)) continue
      const { from, to } = wireEndpointsOf(wire)
      if (!from || !to) continue
      const gap = wireHitDistance(point, from, wire.control_points, to)
      if (gap <= bestDistance) {
        best = wire
        bestDistance = gap
      }
    }
    return best
  }

  /** The sole selected wire (single selection), for handle hit-testing/rendering. */
  function soleSelectedWire(): Wire | null {
    if (store.selection.size !== 1) return null
    const entry = [...store.selection.values()][0]
    return entry.kind === 'wire' ? wireById(entry.id) : null
  }

  function soleSelectedDimension(): Dimension | null {
    if (store.selection.size !== 1) return null
    const entry = [...store.selection.values()][0]
    return entry.kind === 'dimension' ? dimensionById(entry.id) : null
  }

  /** An end handle of the selected dimension under the cursor (spec S8). */
  function dimensionEndHandleAt(
    point: Point,
  ): { dimensionId: string; end: DimensionEndIndex } | null {
    const dimension = soleSelectedDimension()
    if (!dimension) return null
    const gap1 = distance(point, dimension.p1)
    const gap2 = distance(point, dimension.p2)
    const end: DimensionEndIndex = gap1 <= gap2 ? 1 : 2
    if (Math.min(gap1, gap2) > thresholdIn(HANDLE_RADIUS_PX)) return null
    return { dimensionId: dimension.id, end }
  }

  /** A control-point handle of the selected wire under the cursor (spec W2). */
  function wireHandleAt(point: Point): { wireId: string; handleIndex: number } | null {
    const wire = soleSelectedWire()
    if (!wire) return null
    const radius = thresholdIn(HANDLE_RADIUS_PX)
    let best: { wireId: string; handleIndex: number } | null = null
    let bestDistance = radius
    wire.control_points.forEach((point_, handleIndex) => {
      const gap = distance(point, point_)
      if (gap <= bestDistance) {
        best = { wireId: wire.id, handleIndex }
        bestDistance = gap
      }
    })
    return best
  }

  function wallAtPoint(point: Point): Wall | null {
    if (!isKindEditable('wall')) return null
    const list = walls.value
    for (let i = list.length - 1; i >= 0; i--) {
      if (pointInRings(point, wallOutline(toGeometry(list[i])))) return list[i]
    }
    return null
  }

  /** The underlay hits only when present, visible, unlocked and loaded (spec U3). */
  function underlayAtPoint(point: Point): Underlay | null {
    const current = underlay.value
    const size = underlayImageSize.value
    if (!current || !current.visible || current.locked || !size) return null
    return underlayContains(current.transform, size, point) ? current : null
  }

  /** The selected, rotatable underlay (unlocked, visible, image loaded), else null. */
  function rotatableSelectedUnderlay(): { underlay: Underlay; size: ImageSize } | null {
    const current = underlay.value
    const size = underlayImageSize.value
    if (!current || !size || current.locked || !current.visible) return null
    if (!store.isSelected({ kind: 'underlay', id: UNDERLAY_ELEMENT_ID })) return null
    return { underlay: current, size }
  }

  /** Anchor and grab point of the underlay rotation handle when visible (spec U3). */
  function underlayRotationHandle(): { anchor: Point; point: Point } | null {
    const target = rotatableSelectedUnderlay()
    if (!target) return null
    return underlayRotationHandleWorld(
      target.underlay.transform,
      target.size,
      thresholdIn(ROTATION_HANDLE_OFFSET_PX),
    )
  }

  /**
   * The nearest custom guide within the click threshold, or null (spec S9).
   * Guides are infinite lines, so a click near one is only ever a guide click
   * when nothing else was under the cursor.
   */
  function guideAtPoint(point: Point): GuideLine | null {
    const radius = thresholdIn(HANDLE_RADIUS_PX)
    let best: GuideLine | null = null
    let bestDistance = Infinity
    if (!isKindEditable('guide')) return null
    for (const line of guideLines.value) {
      const along = dot(sub(point, line.point), line.dir)
      const gap = distance(point, add(line.point, scale(line.dir, along)))
      if (gap <= radius && gap < bestDistance) {
        best = line
        bestDistance = gap
      }
    }
    return best
  }

  /**
   * Topmost element under the cursor. Openings sit on walls, and annotations
   * render above the structure, so they hit before wall bodies; stairs render
   * under walls and hit after them; the underlay sits below everything and
   * hits last (spec U3: lowest priority, and only when unlocked and visible).
   * Guides come after all of it: they cross the whole plan, so they must never
   * take a click something real could claim (spec S9).
   */
  function elementAtPoint(point: Point): ElementRef | null {
    const opening = isKindEditable('opening')
      ? openingAtPoint(point, openings.value, walls.value)
      : null
    if (opening) return { kind: 'opening', id: opening.id }
    const dimension = isKindEditable('dimension')
      ? dimensionAtPoint(point, dimensions.value, thresholdIn(HANDLE_RADIUS_PX))
      : null
    if (dimension) return { kind: 'dimension', id: dimension.id }
    const label = isKindEditable('label') ? labelAtPoint(point, labels.value) : null
    if (label) return { kind: 'label', id: label.id }
    const device = isKindEditable('device')
      ? deviceAtPoint(point, pickableDevices.value, walls.value, deviceGlyphScale.value)
      : null
    if (device) return { kind: 'device', id: device.id }
    const wire = wireAtPoint(point)
    if (wire) return { kind: 'wire', id: wire.id }
    const wall = wallAtPoint(point)
    if (wall) return wallRef(wall.id)
    const stair = isKindEditable('stairs') ? stairsAtPoint(point, stairs.value) : null
    if (stair) return { kind: 'stairs', id: stair.id }
    if (underlayAtPoint(point)) return { kind: 'underlay', id: UNDERLAY_ELEMENT_ID }
    const guide = guideAtPoint(point)
    if (guide) return { kind: 'guide', id: guide.guideId }
    return null
  }

  function vertexHandleAt(point: Point): { wallId: string; vertexIndex: number } | null {
    const radius = thresholdIn(HANDLE_RADIUS_PX)
    let best: { wallId: string; vertexIndex: number } | null = null
    let bestDistance = Infinity
    for (const wall of walls.value) {
      if (!store.selectedWallIds.has(wall.id)) continue
      handleVertices(wall).forEach((vertex, vertexIndex) => {
        const gap = distance(point, vertex)
        if (gap <= radius && gap < bestDistance) {
          best = { wallId: wall.id, vertexIndex }
          bestDistance = gap
        }
      })
    }
    return best
  }

  function segmentIndexAt(wall: Wall, point: Point): number {
    const ring = wall.closed ? [...wall.vertices, wall.vertices[0]] : wall.vertices
    return projectPointOnPolyline(point, ring)?.segmentIndex ?? 0
  }

  function segmentAt(wall: Wall, point: Point): ActiveSegment {
    return { wallId: wall.id, segmentIndex: segmentIndexAt(wall, point) }
  }

  function flashLock(wallId: string, segments: number[]): void {
    lockFlashState.value = { wallId, segments: [...segments] }
    if (lockFlashTimer) clearTimeout(lockFlashTimer)
    lockFlashTimer = setTimeout(() => {
      lockFlashTimer = null
      lockFlashState.value = null
    }, LOCK_FLASH_MS)
  }

  function onPointerDown(world: Point, modifiers: PressModifiers): void {
    if (state.value.mode !== 'idle') return
    lastWorld = { ...world }
    inputBuffer.value = ''

    const handle = vertexHandleAt(world)
    if (handle) {
      state.value = {
        mode: 'pending',
        intent: { kind: 'vertex', ...handle },
        startWorld: { ...world },
        additive: modifiers.shift,
      }
      return
    }

    const wireHandle = wireHandleAt(world)
    if (wireHandle) {
      state.value = {
        mode: 'pending',
        intent: { kind: 'wireHandle', ...wireHandle },
        startWorld: { ...world },
        additive: modifiers.shift,
      }
      return
    }

    const dimensionEnd = dimensionEndHandleAt(world)
    if (dimensionEnd) {
      state.value = {
        mode: 'pending',
        intent: { kind: 'dimensionEnd', ...dimensionEnd },
        startWorld: { ...world },
        additive: modifiers.shift,
      }
      return
    }

    const rotationHandle = underlayRotationHandle()
    if (rotationHandle && distance(world, rotationHandle.point) <= thresholdIn(HANDLE_RADIUS_PX)) {
      state.value = {
        mode: 'pending',
        intent: { kind: 'underlayRotate' },
        startWorld: { ...world },
        additive: modifiers.shift,
      }
      return
    }

    const hit = elementAtPoint(world)
    if (hit) {
      if (modifiers.shift) {
        store.select([hit], 'toggle')
        state.value = {
          mode: 'pending',
          intent: { kind: 'none' },
          startWorld: { ...world },
          additive: true,
        }
        return
      }
      if (!store.isSelected(hit)) store.select([hit], 'replace')
      const wall = soleSelectedWall.value
      if (wall) pressedSegment.value = segmentAt(wall, world)
      state.value = {
        mode: 'pending',
        intent: modifiers.ctrl && hit.kind === 'device' ? duplicateIntent() : intentFor(hit, world),
        startWorld: { ...world },
        additive: false,
      }
      return
    }

    state.value = {
      mode: 'pending',
      intent: { kind: 'band' },
      startWorld: { ...world },
      additive: modifiers.shift,
    }
  }

  function activateSegmentAt(world: Point): boolean {
    const mode = state.value.mode
    if (mode !== 'idle' && mode !== 'pending') return false
    const hit = elementAtPoint(world)
    const wall = hit?.kind === 'wall' ? wallById(hit.id) : null
    if (!wall) return false
    // On macOS a Ctrl-click presses before it asks for the menu.
    state.value = { mode: 'idle' }
    inputBuffer.value = ''
    if (soleSelectedWall.value?.id !== wall.id) store.select([wallRef(wall.id)], 'replace')
    pressedSegment.value = segmentAt(wall, world)
    return true
  }

  /**
   * Drag intent for a pressed element: a solo selection drags in its own way
   * (wall segment drag, opening slide along its wall, dimension offset drag);
   * anything else — including mixed selections — translates as a body.
   */
  function intentFor(hit: ElementRef, world: Point): DragIntent {
    const selection = store.selection
    if (selection.size === 1 && store.isSelected(hit)) {
      if (hit.kind === 'wall') {
        const wall = wallById(hit.id)
        if (wall) {
          return { kind: 'segment', wallId: wall.id, segmentIndex: segmentIndexAt(wall, world) }
        }
      }
      if (hit.kind === 'opening') return { kind: 'opening', openingId: hit.id }
      if (hit.kind === 'dimension') return { kind: 'dimension', dimensionId: hit.id }
      if (hit.kind === 'device') return { kind: 'device', deviceId: hit.id }
      if (hit.kind === 'wire') return { kind: 'wire', wireId: hit.id }
    }
    return { kind: 'body', refs: [...selection.values()] }
  }

  /** Duplicating covers devices only (spec D3): the rest of the selection is left out of the drag. */
  function duplicateIntent(): DragIntent {
    const refs = [...store.selection.values()]
    return {
      kind: 'duplicate',
      deviceIds: refs.filter((ref) => ref.kind === 'device').map((ref) => ref.id),
    }
  }

  /**
   * Starts a drag of device copies (spec D3), the originals staying put. The
   * copies move as a plain drag of the same devices would: a lone one slides on
   * its wall or moves freely, several translate together. Wall-attached devices
   * of a group sit still in a plain drag, so they are not copied.
   */
  function startDuplicateDrag(deviceIds: readonly string[], startWorld: Point): void {
    const pressed = deviceIds.map(deviceById).filter((device) => device !== null)
    const sources = pressed.length === 1 ? pressed : pressed.filter((device) => device.position)
    if (sources.length === 0) {
      state.value = { mode: 'idle' }
      return
    }
    const copies = sources.map((source) => copyDevice(source, crypto.randomUUID()))
    const duplication: Duplication = {
      copies: sources.map((source, index) => ({ source, copyId: copies[index].id })),
      selectionBefore: [...store.selection.values()],
    }
    store.beginTransaction()
    for (const device of copies) store.mutate({ type: 'addDevice', device })
    store.select(copies.map((copy) => ({ kind: 'device', id: copy.id })))
    if (copies.length === 1) {
      startDeviceSlide(copies[0], startWorld, duplication)
      return
    }
    const originals = emptyBodyOriginals()
    for (const copy of copies) originals.devices.set(copy.id, copy)
    state.value = { mode: 'bodyDrag', originals, startWorld, duplication }
  }

  function startDeviceSlide(
    original: Device,
    startWorld: Point,
    duplication: Duplication | null,
  ): void {
    inputBuffer.value = ''
    activeSide.value = 'left'
    state.value = { mode: 'deviceSlide', original, startWorld, duplication }
  }

  function activateDrag(pending: Extract<PointerState, { mode: 'pending' }>, world: Point): void {
    const intent = pending.intent
    if (intent.kind === 'none') return
    if (intent.kind === 'band') {
      state.value = {
        mode: 'band',
        anchor: pending.startWorld,
        cursor: { ...world },
        additive: pending.additive,
      }
      return
    }
    if (intent.kind === 'vertex') {
      const wall = wallById(intent.wallId)
      if (!wall) return
      const locked = segmentsAtVertex(wall, intent.vertexIndex).filter((segment) =>
        wall.locked_segments.includes(segment),
      )
      if (locked.length > 0) {
        flashLock(wall.id, locked)
        state.value = { mode: 'idle' }
        return
      }
      store.beginTransaction()
      inputBuffer.value = ''
      activeSide.value = 'left'
      chipAnchors.value = NEAR_FACE_ANCHORS
      state.value = {
        mode: 'vertexDrag',
        wallId: wall.id,
        vertexIndex: intent.vertexIndex,
        original: wall,
        startHost: hostContactAt(wall.vertices[intent.vertexIndex], walls.value, wall.id),
      }
      return
    }
    if (intent.kind === 'segment') {
      const wall = wallById(intent.wallId)
      if (!wall) return
      const involved = [intent.segmentIndex, ...segmentsAdjacentTo(wall, intent.segmentIndex)]
      const locked = involved.filter((segment) => wall.locked_segments.includes(segment))
      if (locked.length > 0) {
        flashLock(wall.id, locked)
        state.value = { mode: 'idle' }
        return
      }
      store.beginTransaction()
      inputBuffer.value = ''
      activeSide.value = 'left'
      chipAnchors.value = NEAR_FACE_ANCHORS
      state.value = {
        mode: 'segmentDrag',
        wallId: wall.id,
        segmentIndex: intent.segmentIndex,
        original: wall,
        startWorld: pending.startWorld,
        offsetIn: 0,
      }
      return
    }
    if (intent.kind === 'opening') {
      const opening = openingById(intent.openingId)
      if (!opening || !wallById(opening.wall_id)) {
        state.value = { mode: 'idle' }
        return
      }
      store.beginTransaction()
      state.value = { mode: 'openingSlide', original: opening }
      return
    }
    if (intent.kind === 'dimension') {
      const dimension = dimensionById(intent.dimensionId)
      if (!dimension) {
        state.value = { mode: 'idle' }
        return
      }
      store.beginTransaction()
      state.value = { mode: 'dimensionOffset', original: dimension }
      return
    }
    if (intent.kind === 'dimensionEnd') {
      const dimension = dimensionById(intent.dimensionId)
      if (!dimension) {
        state.value = { mode: 'idle' }
        return
      }
      store.beginTransaction()
      state.value = { mode: 'dimensionEndDrag', original: dimension, end: intent.end }
      return
    }
    if (intent.kind === 'device') {
      const device = deviceById(intent.deviceId)
      if (!device) {
        state.value = { mode: 'idle' }
        return
      }
      store.beginTransaction()
      startDeviceSlide(device, pending.startWorld, null)
      return
    }
    if (intent.kind === 'duplicate') {
      startDuplicateDrag(intent.deviceIds, pending.startWorld)
      return
    }
    if (intent.kind === 'wire') {
      const wire = wireById(intent.wireId)
      if (!wire) {
        state.value = { mode: 'idle' }
        return
      }
      store.beginTransaction()
      state.value = { mode: 'wireDrag', original: wire, startWorld: pending.startWorld }
      return
    }
    if (intent.kind === 'wireHandle') {
      const wire = wireById(intent.wireId)
      if (!wire) {
        state.value = { mode: 'idle' }
        return
      }
      store.beginTransaction()
      state.value = { mode: 'wireHandleDrag', original: wire, handleIndex: intent.handleIndex }
      return
    }
    if (intent.kind === 'underlayRotate') {
      const target = rotatableSelectedUnderlay()
      if (!target) {
        state.value = { mode: 'idle' }
        return
      }
      const centre = underlayToWorld(target.underlay.transform, {
        x: target.size.width / 2,
        y: target.size.height / 2,
      })
      store.beginTransaction()
      state.value = {
        mode: 'underlayRotate',
        original: target.underlay,
        size: target.size,
        centre,
        startPointerDeg: pointerAngleDeg(centre, pending.startWorld),
      }
      return
    }
    const originals = emptyBodyOriginals()
    for (const ref of intent.refs) {
      if (ref.kind === 'wall') {
        const wall = wallById(ref.id)
        if (wall) originals.walls.set(ref.id, wall)
      } else if (ref.kind === 'stairs') {
        const stair = stairs.value.find((candidate) => candidate.id === ref.id)
        if (stair) originals.stairs.set(ref.id, stair)
      } else if (ref.kind === 'label') {
        const label = labels.value.find((candidate) => candidate.id === ref.id)
        if (label) originals.labels.set(ref.id, label)
      } else if (ref.kind === 'dimension') {
        const dimension = dimensionById(ref.id)
        if (dimension) originals.dimensions.set(ref.id, dimension)
      } else if (ref.kind === 'device') {
        // Only positioned devices translate; attached ones move with their wall.
        const device = deviceById(ref.id)
        if (device?.position) originals.devices.set(ref.id, device)
      } else if (ref.kind === 'underlay') {
        const current = underlay.value
        if (current && !current.locked) originals.underlay = current
      }
      // Openings are parametric (spec §4.2): they only move with their wall.
    }
    const lockedWall = [...originals.walls.values()].find((wall) => wall.locked_segments.length > 0)
    if (lockedWall) {
      flashLock(lockedWall.id, [...lockedWall.locked_segments])
      state.value = { mode: 'idle' }
      return
    }
    const total =
      originals.walls.size +
      originals.stairs.size +
      originals.labels.size +
      originals.dimensions.size +
      originals.devices.size +
      (originals.underlay ? 1 : 0)
    if (total === 0) {
      state.value = { mode: 'idle' }
      return
    }
    store.beginTransaction()
    state.value = { mode: 'bodyDrag', originals, startWorld: pending.startWorld, duplication: null }
  }

  function onPointerMove(world: Point): void {
    lastWorld = { ...world }
    const current = state.value
    if (current.mode === 'pending') {
      if (distance(world, current.startWorld) > thresholdIn(DRAG_START_PX)) {
        activateDrag(current, world)
        applyDrag(world)
      }
      return
    }
    if (current.mode === 'band') {
      state.value = { ...current, cursor: { ...world } }
      return
    }
    applyDrag(world)
  }

  function applyDrag(world: Point): void {
    const current = state.value
    if (current.mode === 'vertexDrag') {
      applyVertexDrag(current, world)
    } else if (current.mode === 'segmentDrag') {
      const original = current.original
      const n = original.vertices.length
      const a = original.vertices[current.segmentIndex]
      const b = original.vertices[(current.segmentIndex + 1) % n]
      const p = perpendicular(normalize(sub(b, a)))
      let offset = dot(sub(world, current.startWorld), p)
      if (snapSettings.grid.value) offset = roundToGrid(offset, gridSizeOf(snapSettings))
      applySegmentOffset(current, offset)
    } else if (current.mode === 'openingSlide') {
      applyOpeningSlide(current, world)
    } else if (current.mode === 'deviceSlide') {
      applyDeviceSlide(current, world)
    } else if (current.mode === 'wireHandleDrag') {
      applyWireHandleDrag(current, world)
    } else if (current.mode === 'wireDrag') {
      applyWireDrag(current, world)
    } else if (current.mode === 'underlayRotate') {
      applyUnderlayRotate(current, world)
    } else if (current.mode === 'dimensionOffset') {
      const original = current.original
      let offset = dimensionOffsetFor(original, world)
      if (snapSettings.grid.value) offset = roundToGrid(offset, gridSizeOf(snapSettings))
      store.mutate({
        type: 'updateDimension',
        dimensionId: original.id,
        dimension: { ...original, offset_in: offset },
      })
    } else if (current.mode === 'dimensionEndDrag') {
      applyDimensionEndDrag(current, world)
    } else if (current.mode === 'bodyDrag') {
      let delta = sub(world, current.startWorld)
      if (snapSettings.grid.value) {
        delta = roundPointToGrid(delta, gridSizeOf(snapSettings))
      }
      moveWalls([...current.originals.walls.values()], delta)
      for (const [id, original] of current.originals.stairs) {
        store.mutate({
          type: 'updateStairs',
          stairsId: id,
          stairs: translateStairs(original, delta),
        })
      }
      for (const [id, original] of current.originals.labels) {
        store.mutate({ type: 'updateLabel', labelId: id, label: translateLabel(original, delta) })
      }
      for (const [id, original] of current.originals.dimensions) {
        store.mutate({
          type: 'updateDimension',
          dimensionId: id,
          dimension: translateDimension(original, delta),
        })
      }
      for (const [id, original] of current.originals.devices) {
        store.mutate({
          type: 'updateDevice',
          deviceId: id,
          device: translateDevice(original, delta),
        })
      }
      if (current.originals.underlay) {
        store.mutate({
          type: 'setUnderlay',
          underlay: translateUnderlay(current.originals.underlay, delta),
        })
      }
    }
  }

  /** Moves walls together, as one edit: each by exactly `delta`, however they are joined (spec S3). */
  function moveWalls(originals: readonly Wall[], delta: Point): void {
    if (originals.length === 0) return
    store.mutate({
      type: 'updateWalls',
      walls: originals.map((wall) => translateWall(wall, delta)),
    })
  }

  /**
   * Moves one end of a dimension to the snapped cursor (spec S8). Where the snap
   * lands on wall geometry the end re-anchors to it; anywhere else it becomes a
   * free point, so dragging an anchored end off its wall detaches it. Alt snaps
   * freely, as in the drawing tools. A drop onto the other end is ignored: a
   * dimension of nothing has nothing to draw.
   */
  function applyDimensionEndDrag(
    current: Extract<PointerState, { mode: 'dimensionEndDrag' }>,
    world: Point,
  ): void {
    const original = current.original
    const placed = dimensionEndFor(
      endSnapping.resolve(world, null, altHeld.value),
      walls.value,
      network?.value,
    )
    const edit = placeDimensionEnd(original, current.end, placed.point, placed.anchor)
    if (edit.status !== 'ok') return
    store.mutate({
      type: 'updateDimension',
      dimensionId: original.id,
      dimension: edit.dimension,
    })
  }

  /**
   * Slides an opening along its host wall (spec §4.2): the cursor projects
   * onto the wall's reference line — crossing into another segment of the
   * same wall updates `segment_index` — and `t` clamps so the opening stays
   * within its segment.
   */
  function applyOpeningSlide(
    current: Extract<PointerState, { mode: 'openingSlide' }>,
    world: Point,
  ): void {
    const original = current.original
    const host = wallById(original.wall_id)
    if (!host) return
    const placement = projectOntoWalls(world, [host], Infinity)
    if (!placement) return
    const span = wallSegmentSpan(host, placement.segmentIndex)
    if (!span) return
    store.mutate({
      type: 'updateOpening',
      openingId: original.id,
      opening: {
        ...original,
        segment_index: placement.segmentIndex,
        t: clampOpeningT(placement.tIn, original.width_in, span.lengthIn),
      },
    })
  }

  /**
   * Drags a device (spec §4.2/D1). An attached device slides along its host
   * wall: the cursor projects onto the wall, crossing into another segment
   * updates `segment_index`, crossing to the other face flips `side`, and `t`
   * clamps to the segment span. A positioned (free/ceiling) device translates
   * with grid snap.
   */
  function applyDeviceSlide(
    current: Extract<PointerState, { mode: 'deviceSlide' }>,
    world: Point,
  ): void {
    const original = current.original
    if (original.attachment) {
      const host = wallById(original.attachment.wall_id)
      if (!host) return
      const placement = projectDeviceOntoWalls(world, [host], Infinity)
      if (!placement) return
      const span = wallSegmentSpan(host, placement.segmentIndex)
      if (!span) return
      store.mutate({
        type: 'updateDevice',
        deviceId: original.id,
        device: {
          ...original,
          attachment: {
            ...original.attachment,
            segment_index: placement.segmentIndex,
            t: Math.max(0, Math.min(placement.tIn, span.lengthIn)),
            side: placement.side,
          },
        },
      })
      return
    }
    if (!original.position) return
    let delta = sub(world, current.startWorld)
    if (snapSettings.grid.value) {
      delta = roundPointToGrid(delta, gridSizeOf(snapSettings))
    }
    store.mutate({
      type: 'updateDevice',
      deviceId: original.id,
      device: translateDevice(original, delta),
    })
  }

  function snapToGrid(point: Point): Point {
    if (!snapSettings.grid.value) return point
    return roundPointToGrid(point, gridSizeOf(snapSettings))
  }

  /** Drags one control point of the selected wire freely (spec W2), grid-snapped if enabled. */
  function applyWireHandleDrag(
    current: Extract<PointerState, { mode: 'wireHandleDrag' }>,
    world: Point,
  ): void {
    const original = current.original
    const controlPoints = original.control_points.map((point_, index) =>
      index === current.handleIndex ? snapToGrid(world) : { ...point_ },
    )
    store.mutate({
      type: 'updateWire',
      wireId: original.id,
      wire: { ...original, control_points: controlPoints },
    })
  }

  /** Drags the whole wire curve, translating every control point (spec W2). */
  function applyWireDrag(current: Extract<PointerState, { mode: 'wireDrag' }>, world: Point): void {
    const original = current.original
    let delta = sub(world, current.startWorld)
    if (snapSettings.grid.value) {
      delta = roundPointToGrid(delta, gridSizeOf(snapSettings))
    }
    const controlPoints = original.control_points.map((point_) => add(point_, delta))
    store.mutate({
      type: 'updateWire',
      wireId: original.id,
      wire: { ...original, control_points: controlPoints },
    })
  }

  /**
   * Rotates the underlay about its image centre so the handle follows the
   * cursor (spec U3), snapping to ROTATION_SNAP_DEG steps while angle
   * snapping is on (Alt bypasses, like vertex drags).
   */
  function applyUnderlayRotate(
    current: Extract<PointerState, { mode: 'underlayRotate' }>,
    world: Point,
  ): void {
    const delta = pointerAngleDeg(current.centre, world) - current.startPointerDeg
    let degrees = current.original.transform.rotation_deg + delta
    if (snapSettings.angle.value && !altHeld.value) {
      degrees = Math.round(degrees / ROTATION_SNAP_DEG) * ROTATION_SNAP_DEG
    }
    degrees = normalizeDegrees(degrees)
    store.mutate({
      type: 'setUnderlay',
      underlay: {
        ...current.original,
        transform: rotatedAboutCenter(current.original.transform, current.size, degrees),
      },
    })
  }

  /**
   * Moves a vertex to its angle-preserving position (spec S3), or freely with
   * Alt or angle snap off. One that stood on a host wall stays on it, still
   * preserving angles, while the cursor is within snapping range of the line it
   * stood on (spec S2a).
   */
  function applyVertexDrag(
    current: Extract<PointerState, { mode: 'vertexDrag' }>,
    world: Point,
  ): void {
    const original = current.original
    let position: Point
    if (altHeld.value || !snapSettings.angle.value) {
      position = snapping.resolve(world, null, false).point
    } else {
      const { prev, next } = handleNeighbours(original, current.vertexIndex)
      const onHost =
        current.startHost &&
        constrainedVertexOnLine(
          prev,
          next,
          world,
          hostContactLine(current.startHost),
          thresholdIn(SNAP_THRESHOLD_PX),
        )
      position = onHost ?? constrainedVertexPosition(prev, next, world)
    }
    store.mutate({
      type: 'updateWall',
      wallId: original.id,
      wall: withHandleAt(original, current.vertexIndex, position),
    })
  }

  function applySegmentOffset(
    current: Extract<PointerState, { mode: 'segmentDrag' }>,
    offset: number,
  ): void {
    const { original } = current
    const ring = unfoldRing(original)
    const n = ring.vertices.length
    const aIndex = current.segmentIndex
    const bIndex = (current.segmentIndex + 1) % n
    const a = ring.vertices[aIndex]
    const b = ring.vertices[bIndex]
    const u = normalize(sub(b, a))
    const move = scale(perpendicular(u), offset)

    const vertices = ring.vertices.map((v) => ({ ...v }))
    vertices[aIndex] = solveStretchedJoint(ring, aIndex, bIndex, move, u, 'before')
    vertices[bIndex] = solveStretchedJoint(ring, aIndex, bIndex, move, u, 'after')

    state.value = { ...current, offsetIn: offset }
    store.mutate({
      type: 'updateWall',
      wallId: original.id,
      wall: { ...original, vertices: refoldVertices(original, vertices) },
    })
  }

  /**
   * New position of one endpoint of a dragged segment: the intersection of
   * the segment's translated line with the adjacent segment's original line,
   * so the adjacent segment stretches while keeping its direction (spec S3).
   * Chain ends and collinear neighbours translate with the segment.
   */
  function solveStretchedJoint(
    wall: Wall,
    aIndex: number,
    bIndex: number,
    move: Point,
    u: Point,
    side: 'before' | 'after',
  ): Point {
    const n = wall.vertices.length
    const jointIndex = side === 'before' ? aIndex : bIndex
    const joint = wall.vertices[jointIndex]
    const fallback = add(joint, move)
    let neighbourIndex: number
    if (side === 'before') {
      if (jointIndex === 0 && !wall.closed) return fallback
      neighbourIndex = (jointIndex - 1 + n) % n
    } else {
      if (jointIndex === n - 1 && !wall.closed) return fallback
      neighbourIndex = (jointIndex + 1) % n
    }
    const neighbour = wall.vertices[neighbourIndex]
    const neighbourDir = normalize(sub(joint, neighbour))
    return lineIntersection(add(joint, move), u, neighbour, neighbourDir) ?? fallback
  }

  function currentGaps(current: Extract<PointerState, { mode: 'segmentDrag' }>): ParallelFaceGaps {
    const wall = wallById(current.wallId) ?? current.original
    const n = wall.vertices.length
    return parallelFaceGaps(
      {
        a: wall.vertices[current.segmentIndex],
        b: wall.vertices[(current.segmentIndex + 1) % n],
        thicknessIn: wall.thickness_in,
        reference: wall.reference,
      },
      walls.value,
      { wallId: wall.id, segmentIndex: current.segmentIndex },
      chipAnchors.value,
    )
  }

  function effectiveSide<T>(gaps: { left: T | null; right: T | null }): 'left' | 'right' {
    if (gaps[activeSide.value]) return activeSide.value
    return activeSide.value === 'left' ? 'right' : 'left'
  }

  /** Live along-wall gaps for the device being slid (spec S2a). */
  function currentDeviceGaps(current: Extract<PointerState, { mode: 'deviceSlide' }>): DeviceGaps {
    const device = deviceById(current.original.id) ?? current.original
    if (!device.attachment) return { left: null, right: null }
    const host = wallById(device.attachment.wall_id)
    if (!host) return { left: null, right: null }
    return deviceWallGaps(
      host,
      device.attachment.segment_index,
      device.attachment.t,
      device.attachment.side,
      walls.value,
    )
  }

  /**
   * The host wall the dragged vertex stands on, with the side its wall leaves
   * the host on and the wall's travel direction there (spec S2a); `null` while
   * it is off every wall.
   */
  function vertexHost(current: Extract<PointerState, { mode: 'vertexDrag' }>): {
    contact: HostContact
    side: 'left' | 'right'
    direction: Point
    wall: Wall
  } | null {
    const wall = wallById(current.wallId)
    if (!wall) return null
    const n = wall.vertices.length
    const vertex = wall.vertices[current.vertexIndex]
    const contact = vertex ? hostContactAt(vertex, walls.value, wall.id) : null
    if (!vertex || !contact) return null
    const atEnd = current.vertexIndex === n - 1 && !wall.closed
    const inner = wall.vertices[atEnd ? n - 2 : (current.vertexIndex + 1) % n]
    if (!inner) return null
    const a = contact.wall.vertices[contact.segmentIndex]
    const b = contact.wall.vertices[(contact.segmentIndex + 1) % contact.wall.vertices.length]
    const side = cross(sub(b, a), sub(inner, a)) < 0 ? 'left' : 'right'
    return { contact, side, direction: atEnd ? sub(vertex, inner) : sub(inner, vertex), wall }
  }

  /** Live along-host gaps for a dragged vertex standing on a host wall (spec S2a). */
  function currentVertexGaps(
    current: Extract<PointerState, { mode: 'vertexDrag' }>,
  ): HostOffsetGaps | null {
    const host = vertexHost(current)
    if (!host) return null
    return hostOffsetGaps(
      host.contact.wall,
      host.contact.segmentIndex,
      {
        t: host.contact.t,
        side: host.side,
        direction: host.direction,
        offsetIn: host.contact.offsetIn,
        thicknessIn: host.wall.thickness_in,
        reference: host.wall.reference,
      },
      walls.value,
      {
        anchors: chipAnchors.value,
        exclude: segmentsAtVertex(host.wall, current.vertexIndex).map((segmentIndex) => ({
          wallId: host.wall.id,
          segmentIndex,
        })),
      },
    )
  }

  function onPointerUp(world: Point): void {
    const current = state.value
    if (current.mode === 'pending') {
      if (current.intent.kind === 'band' && !current.additive) store.clearSelection()
      state.value = { mode: 'idle' }
      return
    }
    if (current.mode === 'band') {
      applyBandSelection({ ...current, cursor: { ...world } })
      state.value = { mode: 'idle' }
      return
    }
    if (current.mode !== 'idle') finishDrag()
  }

  /**
   * Commits the live drag as one undo step. Copies dropped back on their
   * originals are discarded instead: they would sit there unseen.
   */
  function finishDrag(): void {
    const duplication = duplicationOf(state.value)
    const stacked = duplication?.copies.some(({ source, copyId }) => {
      const copy = deviceById(copyId)
      return copy !== null && samePlacement(source, copy)
    })
    if (stacked) {
      cancelDrag()
      return
    }
    store.commitTransaction()
    inputBuffer.value = ''
    state.value = { mode: 'idle' }
  }

  /** Bounds of one element for band selection (spec E2); `null` when degenerate. */
  function elementBounds(ref: ElementRef): Bounds | null {
    if (ref.kind === 'wall') {
      const wall = wallById(ref.id)
      return wall ? boundsOfRings(wallOutline(toGeometry(wall))) : null
    }
    if (ref.kind === 'opening') {
      const opening = openingById(ref.id)
      const wall = opening ? wallById(opening.wall_id) : null
      if (!opening || !wall) return null
      const rect = openingWorldRect(wall, opening)
      return rect ? boundsOfPoints(rect) : null
    }
    if (ref.kind === 'stairs') {
      const stair = stairs.value.find((candidate) => candidate.id === ref.id)
      return stair ? boundsOfPoints(stairsCorners(stair)) : null
    }
    if (ref.kind === 'label') {
      const label = labels.value.find((candidate) => candidate.id === ref.id)
      return label ? labelBounds(label) : null
    }
    if (ref.kind === 'device') {
      const device = deviceById(ref.id)
      const placement = device ? deviceWorldPlacement(device, walls.value) : null
      return placement ? boundsOfPoints(placement.bounds) : null
    }
    if (ref.kind === 'wire') {
      const wire = wireById(ref.id)
      if (!wire) return null
      const { from, to } = wireEndpointsOf(wire)
      if (!from || !to) return null
      return boundsOfPoints(sampleWirePoints(from, wire.control_points, to))
    }
    const dimension = dimensionById(ref.id)
    if (!dimension) return null
    const layout = dimensionLayout(dimension)
    const points = layout
      ? [dimension.p1, dimension.p2, layout.line.a, layout.line.b, layout.textAnchor]
      : [dimension.p1, dimension.p2]
    return boundsOfPoints(points)
  }

  function applyBandSelection(current: Extract<PointerState, { mode: 'band' }>): void {
    const band = boundsOfPoints([current.anchor, current.cursor])
    if (!band) return
    const refs: ElementRef[] = []
    const candidates: ElementRef[] = [
      ...walls.value.map((wall) => wallRef(wall.id)),
      ...openings.value.map((opening): ElementRef => ({ kind: 'opening', id: opening.id })),
      ...stairs.value.map((stair): ElementRef => ({ kind: 'stairs', id: stair.id })),
      ...labels.value.map((label): ElementRef => ({ kind: 'label', id: label.id })),
      ...dimensions.value.map((dim): ElementRef => ({ kind: 'dimension', id: dim.id })),
      ...pickableDevices.value.map((device): ElementRef => ({ kind: 'device', id: device.id })),
      ...wires.value
        .filter((wire) => isCircuitWiresVisible(wire.circuit_id))
        .map((wire): ElementRef => ({ kind: 'wire', id: wire.id })),
    ].filter((candidate) => isKindEditable(candidate.kind))
    for (const candidate of candidates) {
      const bounds = elementBounds(candidate)
      if (bounds && boundsIntersect(band, bounds)) refs.push(candidate)
    }
    store.select(refs, current.additive ? 'add' : 'replace')
  }

  function cancelDrag(): boolean {
    const current = state.value
    if (current.mode === 'band' || current.mode === 'pending') {
      state.value = { mode: 'idle' }
      return true
    }
    if (current.mode !== 'idle') {
      const duplication = duplicationOf(current)
      // A selection made since the drag started is not the drag's to undo.
      const ownsSelection = duplication?.copies.some(({ copyId }) =>
        store.isSelected({ kind: 'device', id: copyId }),
      )
      store.abortTransaction()
      if (duplication && ownsSelection) store.select(duplication.selectionBefore)
      inputBuffer.value = ''
      state.value = { mode: 'idle' }
      return true
    }
    return false
  }

  function applyTypedGap(current: Extract<PointerState, { mode: 'segmentDrag' }>): void {
    const typed = parseFeetInches(inputBuffer.value)
    inputBuffer.value = ''
    if (typed === null || typed < 0) return
    const gaps = currentGaps(current)
    const side = effectiveSide(gaps)
    const gap = gaps[side]
    if (!gap) return
    const adjust = gap.distanceIn - typed
    const offset = current.offsetIn + (side === 'left' ? adjust : -adjust)
    applySegmentOffset(current, offset)
    store.commitTransaction()
    state.value = { mode: 'idle' }
  }

  /** Repositions a sliding device so the active-side gap equals the typed value (spec S2a). */
  function applyTypedDeviceGap(current: Extract<PointerState, { mode: 'deviceSlide' }>): void {
    const typed = parseFeetInches(inputBuffer.value)
    inputBuffer.value = ''
    if (typed === null || typed < 0) return
    const device = deviceById(current.original.id) ?? current.original
    if (!device.attachment) return
    const gaps = currentDeviceGaps(current)
    const side = effectiveSide(gaps)
    const gap = gaps[side]
    if (!gap) return
    const host = wallById(device.attachment.wall_id)
    const span = host ? wallSegmentSpan(host, device.attachment.segment_index) : null
    if (!span) return
    const rawT = side === 'left' ? gap.featureT + typed : gap.featureT - typed
    const t = Math.max(0, Math.min(rawT, span.lengthIn))
    store.mutate({
      type: 'updateDevice',
      deviceId: device.id,
      device: { ...device, attachment: { ...device.attachment, t } },
    })
    finishDrag()
  }

  /**
   * Moves a dragged vertex along its host so the active chip reads the typed
   * value (spec S2a), keeping it on the host line it rides. A value landing
   * past the host segment is refused and the drag goes on.
   */
  function applyTypedVertexOffset(current: Extract<PointerState, { mode: 'vertexDrag' }>): void {
    const typed = parseFeetInches(inputBuffer.value)
    inputBuffer.value = ''
    const host = vertexHost(current)
    const gaps = currentVertexGaps(current)
    if (typed === null || typed < 0 || !host || !gaps) return
    const gap = gaps[effectiveSide(gaps)]
    if (!gap) return
    const { a, b } = hostContactLine(host.contact)
    const t = hostOffsetT(gap, typed)
    if (t <= 0 || t >= distance(a, b)) return
    const position = add(a, scale(normalize(sub(b, a)), t))
    store.mutate({
      type: 'updateWall',
      wallId: host.wall.id,
      wall: withHandleAt(host.wall, current.vertexIndex, position),
    })
    store.commitTransaction()
    state.value = { mode: 'idle' }
  }

  /**
   * Types the exact length of the active segment (spec S3b). Only length
   * characters are taken, plus Backspace and Enter once something is typed, so
   * every other key keeps its meaning under Select (E4, E10).
   */
  function handleSegmentLengthKey(key: string): boolean {
    const active = activeSegment.value
    const wall = soleSelectedWall.value
    if (!active || !wall) return false
    if (key === 'Enter' && inputBuffer.value !== '') {
      applyTypedLength(wall, active.segmentIndex)
      return true
    }
    if (!isBufferKey(key)) return false
    if (inputBuffer.value === '') {
      if (key === 'Backspace' || key === ' ') return false
      if (wall.locked_segments.includes(active.segmentIndex)) {
        options.onSegmentEdit?.(lockedSegmentRefusal(active.segmentIndex))
        return true
      }
    }
    inputBuffer.value =
      key === 'Backspace' ? inputBuffer.value.slice(0, -1) : inputBuffer.value + key
    return true
  }

  /** A refused length stays typed, so it can be corrected. */
  function applyTypedLength(wall: Wall, segmentIndex: number): void {
    const edit = editSegmentLength(
      wall,
      segmentIndex,
      inputBuffer.value,
      options.displayPrecisionIn?.value ?? DEFAULT_DISPLAY_PRECISION_IN,
    )
    if (!edit.ok) {
      options.onSegmentEdit?.(edit.refusal)
      return
    }
    inputBuffer.value = ''
    if (edit.wall !== wall) store.mutate({ type: 'updateWall', wallId: wall.id, wall: edit.wall })
    options.onSegmentEdit?.(null)
  }

  /** Moves the active chip to its next anchor (spec S2a); false when there is no chip. */
  function cycleAnchor(gaps: HostOffsetGaps | ParallelFaceGaps): boolean {
    const side = effectiveSide<unknown>(gaps)
    if (!gaps[side]) return false
    chipAnchors.value = {
      ...chipAnchors.value,
      [side]: nextDimensionAnchor(chipAnchors.value[side]),
    }
    return true
  }

  function handleKey(key: string): boolean {
    if (key === 'Alt') {
      setAlt(true)
      return isDragging.value
    }
    if (key === 'Escape') {
      if (cancelDrag()) return true
      if (inputBuffer.value !== '') {
        inputBuffer.value = ''
        return true
      }
      if (store.selection.size > 0) {
        store.clearSelection()
        return true
      }
      return false
    }
    const current = state.value
    if (current.mode === 'idle') return handleSegmentLengthKey(key)
    if (current.mode === 'vertexDrag') {
      const gaps = currentVertexGaps(current)
      if (!gaps && inputBuffer.value === '') return false
      if (gaps && key.toLowerCase() === DIMENSION_ANCHOR_KEY) return cycleAnchor(gaps)
    } else if (current.mode === 'segmentDrag') {
      if (key.toLowerCase() === DIMENSION_ANCHOR_KEY) return cycleAnchor(currentGaps(current))
    } else if (current.mode !== 'deviceSlide') {
      return false
    }
    if (key === 'Tab') {
      activeSide.value = activeSide.value === 'left' ? 'right' : 'left'
      return true
    }
    if (key === 'Enter') {
      if (inputBuffer.value === '') return false
      if (current.mode === 'segmentDrag') applyTypedGap(current)
      else if (current.mode === 'deviceSlide') applyTypedDeviceGap(current)
      else applyTypedVertexOffset(current)
      return true
    }
    if (key === 'Backspace') {
      if (inputBuffer.value === '') return false
      inputBuffer.value = inputBuffer.value.slice(0, -1)
      return true
    }
    if (isBufferKey(key)) {
      if (key === ' ' && inputBuffer.value === '') return false
      inputBuffer.value += key
      return true
    }
    return false
  }

  function setAlt(held: boolean): void {
    if (altHeld.value === held) return
    altHeld.value = held
    const mode = state.value.mode
    if (
      (mode === 'vertexDrag' || mode === 'underlayRotate' || mode === 'dimensionEndDrag') &&
      lastWorld
    ) {
      applyDrag(lastWorld)
    }
  }

  function nudge(dx: number, dy: number, big: boolean): boolean {
    // Its commit would close the live drag's undo step.
    if (isDragging.value) return false
    const wallIds = store.selectedWallIds
    const selectedWalls = walls.value.filter(
      (wall) => wallIds.has(wall.id) && isKindEditable('wall'),
    )
    const selectedStairs = stairs.value.filter(
      (stair) => isKindEditable('stairs') && store.isSelected({ kind: 'stairs', id: stair.id }),
    )
    const selectedLabels = labels.value.filter(
      (label) => isKindEditable('label') && store.isSelected({ kind: 'label', id: label.id }),
    )
    const selectedDimensions = dimensions.value.filter(
      (dimension) =>
        isKindEditable('dimension') && store.isSelected({ kind: 'dimension', id: dimension.id }),
    )
    // Only positioned devices nudge; attached ones are parametric to their wall.
    const selectedDevices = pickableDevices.value.filter(
      (device) =>
        device.position &&
        isKindEditable('device') &&
        store.isSelected({ kind: 'device', id: device.id }),
    )
    const selectedUnderlay =
      store.isSelected({ kind: 'underlay', id: UNDERLAY_ELEMENT_ID }) &&
      underlay.value &&
      !underlay.value.locked
        ? underlay.value
        : null
    const total =
      selectedWalls.length +
      selectedStairs.length +
      selectedLabels.length +
      selectedDimensions.length +
      selectedDevices.length +
      (selectedUnderlay ? 1 : 0)
    if (total === 0) return false
    const lockedWall = selectedWalls.find((wall) => wall.locked_segments.length > 0)
    if (lockedWall) {
      flashLock(lockedWall.id, [...lockedWall.locked_segments])
      return true
    }
    const step = big ? NUDGE_BIG_STEP_IN : NUDGE_STEP_IN
    const delta = { x: dx * step, y: dy * step }
    store.beginTransaction()
    moveWalls(selectedWalls, delta)
    for (const stair of selectedStairs) {
      store.mutate({
        type: 'updateStairs',
        stairsId: stair.id,
        stairs: translateStairs(stair, delta),
      })
    }
    for (const label of selectedLabels) {
      store.mutate({ type: 'updateLabel', labelId: label.id, label: translateLabel(label, delta) })
    }
    for (const dimension of selectedDimensions) {
      store.mutate({
        type: 'updateDimension',
        dimensionId: dimension.id,
        dimension: translateDimension(dimension, delta),
      })
    }
    for (const device of selectedDevices) {
      store.mutate({
        type: 'updateDevice',
        deviceId: device.id,
        device: translateDevice(device, delta),
      })
    }
    if (selectedUnderlay) {
      store.mutate({ type: 'setUnderlay', underlay: translateUnderlay(selectedUnderlay, delta) })
    }
    store.commitTransaction()
    return true
  }

  const preview = computed<SelectToolPreview>(() => {
    const current = state.value

    const handles: SelectToolPreview['handles'] = []
    for (const wall of walls.value) {
      if (!store.selectedWallIds.has(wall.id)) continue
      handleVertices(wall).forEach((point, vertexIndex) => {
        handles.push({ wallId: wall.id, vertexIndex, point })
      })
    }

    let band: Bounds | null = null
    if (current.mode === 'band') {
      band = boundsOfPoints([current.anchor, current.cursor])
    }

    const wireHandles: SelectToolPreview['wireHandles'] = []
    const wireEndpoints: Point[] = []
    const selectedWire = soleSelectedWire()
    if (selectedWire) {
      selectedWire.control_points.forEach((point, handleIndex) => {
        wireHandles.push({ wireId: selectedWire.id, handleIndex, point })
      })
      const { from, to } = wireEndpointsOf(selectedWire)
      if (from) wireEndpoints.push(from)
      if (to) wireEndpoints.push(to)
    }

    const dimensionHandles: SelectToolPreview['dimensionHandles'] = []
    const selectedDimension = soleSelectedDimension()
    if (selectedDimension) {
      dimensionHandles.push(
        {
          dimensionId: selectedDimension.id,
          end: 1,
          point: selectedDimension.p1,
          anchored: selectedDimension.anchor1 !== null,
        },
        {
          dimensionId: selectedDimension.id,
          end: 2,
          point: selectedDimension.p2,
          anchored: selectedDimension.anchor2 !== null,
        },
      )
    }

    const chips: DimensionChip[] = []
    if (current.mode === 'segmentDrag') {
      const gaps = currentGaps(current)
      chips.push(
        ...anchoredChips(gaps, effectiveSide(gaps), (inches) =>
          formatFeetInches(inches, options.displayPrecisionIn?.value),
        ),
      )
    } else if (current.mode === 'deviceSlide') {
      const gaps = currentDeviceGaps(current)
      const active = effectiveSide(gaps)
      for (const gap of [gaps.left, gaps.right]) {
        if (!gap) continue
        chips.push({
          side: gap.side,
          distanceIn: gap.distanceIn,
          label: formatFeetInches(gap.distanceIn, options.displayPrecisionIn?.value),
          from: gap.from,
          to: gap.to,
          active: gap.side === active,
          faceSide: null,
          anchor: null,
        })
      }
    } else if (current.mode === 'vertexDrag') {
      const gaps = currentVertexGaps(current)
      if (gaps) {
        chips.push(
          ...anchoredChips(gaps, effectiveSide(gaps), (inches) =>
            formatFeetInches(inches, options.displayPrecisionIn?.value),
          ),
        )
      }
    }

    return {
      band,
      handles,
      wireHandles,
      wireEndpoints,
      dimensionHandles,
      underlayRotationHandle: underlayRotationHandle(),
      chips,
      activeSegment: activeSegment.value && {
        ...activeSegment.value,
        typed: current.mode === 'idle' && inputBuffer.value !== '' ? inputBuffer.value : null,
      },
      lockFlash: lockFlashState.value,
      dragging: isDragging.value,
    }
  })

  function deactivate(): void {
    cancelDrag()
    resetActiveSegment()
    altHeld.value = false
    lastWorld = null
    if (lockFlashTimer) {
      clearTimeout(lockFlashTimer)
      lockFlashTimer = null
    }
    lockFlashState.value = null
  }

  return {
    preview,
    activeSegment,
    inputBuffer,
    isDragging,
    isDuplicating,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    activateSegmentAt,
    handleKey,
    setAlt,
    nudge,
    flashLock,
    deactivate,
  }
}
