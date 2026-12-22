import { computed, shallowRef, ref } from 'vue'
import type { ComputedRef, Ref, ShallowRef } from 'vue'

import type { Joint, Point, TeeJoint, Wall, WallEnd } from '@/types/plan'
import {
  EPSILON,
  NEAR_FACE_ANCHORS,
  add,
  alignedClose,
  anchoredChips,
  autoSquareClose,
  cornerHostSegment,
  cornerJointId,
  cross,
  distance,
  dot,
  endCornerHost,
  flushJointId,
  flushSpinePoint,
  hostOffsetGaps,
  hostOffsetT,
  nextDimensionAnchor,
  normalize,
  perpendicular,
  scale,
  sub,
  surfaceAnchor,
  teeJointId,
  wallFacePolylines,
  wallOutline,
  wallsTurningAt,
} from '@/utils/geometry'
import type {
  AlignmentGuide,
  ChipAnchors,
  DimensionChip,
  FlushPlacement,
  HostOffsetGaps,
  ResolvedNetwork,
  SurfaceAnchor,
  WallFacePolylines,
  WallReference,
} from '@/utils/geometry'
import { formatFeetInches, parseFeetInches } from '@/utils/units'

import type {
  SnapChainContext,
  SnapGuide,
  SnapMarkerKind,
  SnapResult,
  SnapTarget,
  UseSnappingReturn,
  WallSnapAttachment,
} from './useSnapping'

/** Interior 3½" is the default thickness preset (spec S1). */
export const DEFAULT_WALL_THICKNESS_IN = 3.5
const THICKNESS_TOLERANCE_IN = 1e-9
const MIN_COMMIT_VERTICES = 2
const REFERENCE_CYCLE: readonly WallReference[] = ['center', 'left', 'right']
const BUFFER_CHAR_PATTERN = /^[0-9'"/. ]$/
/**
 * Cycles the active host-offset chip's anchor (spec S2a), in the wall tool and
 * during a vertex drag; a letter no tool or mode claims.
 */
export const DIMENSION_ANCHOR_KEY = 'a'

/** True for single characters that belong to the exact-input buffer (spec S2). */
export function isBufferKey(key: string): boolean {
  return key === 'Backspace' || BUFFER_CHAR_PATTERN.test(key)
}

/** Everything the drawing overlay needs to visualize the pending wall (spec E6). */
export interface WallToolPreview {
  /** Vertices committed to the pending chain so far. */
  vertices: Point[]
  /** Snapped cursor position — the vertex the next click would place. */
  point: Point | null
  /** Pending segment from the last placed vertex to the snapped cursor. */
  segment: { a: Point; b: Point } | null
  /** Wall-body silhouette rings of the whole pending chain incl. the preview segment. */
  rings: Point[][]
  /**
   * Effective reference polyline of the pending chain — vertices plus the
   * snapped cursor, or the close-adjusted loop while the close affordance is
   * engaged (spec S1c) — so the overlay draws exactly what a commit creates.
   */
  chain: Point[]
  /** Face polylines of the pending chain, for the S1a left/right face tints. */
  faces: WallFacePolylines | null
  /** Live length of the pending segment, formatted for the on-canvas label. */
  lengthLabel: string | null
  marker: { kind: Exclude<SnapMarkerKind, 'close'>; point: Point } | null
  guide: SnapGuide | null
  /** Alignment line through the chain start when the pending point lines up with it (spec S1c). */
  alignGuide: SnapGuide | null
  /** Alignment guides through nearby geometry anchors when `point` snapped onto them (spec S1e). */
  alignmentGuides: readonly AlignmentGuide[]
  /** Chain-start point when the close-loop affordance is engaged (spec S1c). */
  closePoint: Point | null
  reference: WallReference
  thicknessIn: number
  /**
   * Live offsets along the host wall the first vertex would land on (spec
   * S2a); empty once the chain has started or away from a host.
   */
  chips: DimensionChip[]
  /**
   * Whether the pending point is frozen while an offset is typed — the only
   * time the chips hold still long enough to click (anchor cycling).
   */
  chipsLocked: boolean
}

export interface UseWallToolOptions {
  /** Shared snap engine; also provides the snap settings and threshold. */
  snapping: UseSnappingReturn
  /**
   * The plan's walls, for the temporary dimensions along a host wall (spec
   * S2a). Without them no offsets show and typing waits for the first vertex.
   */
  walls?: Ref<readonly Wall[]> | ComputedRef<readonly Wall[]>
  /** Receives each finished wall; the caller dispatches the store command. */
  commit: (wall: Wall, joints: Joint[]) => void
  /**
   * The resolved network, for continuing an existing wall's surface flush
   * (`docs/WALL_NETWORK.md` §6). Without it a surface-terminus snap still lands
   * on the corner, it simply is not offset into a shared surface.
   */
  network?: Ref<ResolvedNetwork>
  /**
   * Plan-level thickness presets driving the smart defaults (spec S1d).
   * Preset convention (spec §5.9 tier 2): the list is ordered from outermost
   * to innermost — the FIRST preset is the exterior wall preset and the LAST
   * is the interior default (seeded [12, 4.5, 3.5]: 12" exterior, 3.5"
   * interior default). Omitted or empty disables the smart preset flow.
   */
  presetsIn?: Ref<readonly number[]> | ComputedRef<readonly number[]>
  /** Whether the plan already contains a closed wall loop (spec S1d). */
  hasClosedLoop?: Ref<boolean> | ComputedRef<boolean>
  /** Notified when closing a loop auto-switches to the interior default (spec S1d). */
  onAutoPreset?: (thicknessIn: number) => void
  /** Display precision for the live length label (spec §5.9 tier 2); 1/8" when omitted. */
  displayPrecisionIn?: Ref<number> | ComputedRef<number>
}

export interface UseWallToolReturn {
  thicknessIn: Ref<number>
  reference: Ref<WallReference>
  /** Colour override applied to the next wall; null takes the role default (spec S1f). */
  color: Ref<string | null>
  inputBuffer: Ref<string>
  isDrawing: ComputedRef<boolean>
  preview: ComputedRef<WallToolPreview | null>
  setCursor: (point: Point | null) => void
  setAlt: (held: boolean) => void
  setThickness: (thicknessIn: number) => void
  setReference: (reference: WallReference) => void
  setColor: (color: string | null) => void
  cycleReference: () => void
  /** Cycles one offset chip between near face, reference line and far face, and makes it active (spec S2a). */
  cycleChipAnchor: (side: 'left' | 'right') => void
  onClick: (world: Point) => void
  onDoubleClick: () => void
  /**
   * Routes a key press to the tool; returns true when consumed (the caller
   * must then preventDefault/stopPropagation). Handles Enter, Escape, Tab,
   * Backspace, Alt, A and the exact-input buffer characters.
   *
   * What typing drives depends on the state (specs S2/S2a): before the first
   * vertex, with the pending point on a host wall, it is an OFFSET along that
   * host — Tab picks which side's chip, A cycles its anchor, Enter places the
   * first vertex; once the chain has started it is the LENGTH of the next
   * segment and Tab cycles the reference side. Esc clears a typed value
   * before it finishes anything.
   */
  handleKey: (key: string) => boolean
  cancel: () => void
  /** Cancels the pending chain and clears modifier state (on tool switch). */
  deactivate: () => void
  /**
   * Applies the smart preset for arming (spec S1d): exterior preset while the
   * plan has no closed loop, interior default once one exists. Also clears
   * any explicit-pick override, re-enabling the loop-close auto-switch. Call
   * every time the wall tool becomes the active tool.
   */
  arm: () => void
}

/**
 * Wall drawing state machine (specs S1/S1a/S1c/S1d/S2/S2a): click to place
 * reference vertices, Enter/double-click to finish (a click landing on an
 * existing wall finishes there), Esc likewise finishes, Tab to cycle the reference
 * side, typed lengths for exact input, a close-loop affordance with
 * aligned-close correction and auto-square corner insertion, and the smart
 * thickness flow — exterior preset on an empty plan, interior default once a
 * loop exists or closes, always overridden by an explicit pick. Before the
 * first click, a pending point on a host wall shows its offsets along that
 * wall and takes a typed one (placement by offset). Committed
 * walls carry the tool's colour override, `null` by default so each wall takes
 * the role colour its thickness implies (spec S1f).
 *
 * Headless by design: all inputs are injected (snap engine, commit callback)
 * and interaction arrives via methods, so the machine is testable without a
 * DOM or a component tree.
 */
export function useWallTool(options: UseWallToolOptions): UseWallToolReturn {
  const { snapping, commit, onAutoPreset, network } = options
  const walls = options.walls ?? ref<readonly Wall[]>([])
  const presetsIn = options.presetsIn ?? ref<readonly number[]>([])
  const hasClosedLoop = options.hasClosedLoop ?? ref(false)

  const thicknessIn = ref(DEFAULT_WALL_THICKNESS_IN)
  const reference = ref<WallReference>('center')
  const color = ref<string | null>(null)
  const inputBuffer = ref('')
  const vertices: ShallowRef<Point[]> = shallowRef([])
  const cursor: ShallowRef<Point | null> = shallowRef(null)
  const altHeld = ref(false)
  const offsetSide = ref<'left' | 'right'>('left')
  const offsetAnchors = ref<ChipAnchors>(NEAR_FACE_ANCHORS)
  /** The pending point frozen when an offset started being typed (spec S2a). */
  const lockedSnap: ShallowRef<{ snap: SnapResult; cursor: Point } | null> = shallowRef(null)

  let startAttachment: WallSnapAttachment | null = null
  let lastAttachment: WallSnapAttachment | null = null
  /** What the first and most recent clicks captured, for the relations to record. */
  let startTarget: SnapTarget | null = null
  let lastTarget: SnapTarget | null = null
  // Whether the user explicitly picked a thickness since the last arm; an
  // explicit pick always wins and suppresses the smart presets (spec S1d).
  let manualOverride = false

  const isDrawing = computed(() => vertices.value.length > 0)

  function chainContext(): SnapChainContext | null {
    // The ALIGNED chain, so closing a loop targets where the first vertex really
    // is: a flush start sits offset from the corner the user clicked, and
    // closing onto the raw corner would leave a misclosure of that offset.
    const chain = vertices.value.length >= 2 ? alignedChain(vertices.value, null) : vertices.value
    if (chain.length === 0) return null
    return { start: chain[0], last: chain[chain.length - 1], vertexCount: chain.length }
  }

  const offsetLocked = computed(() => lockedSnap.value !== null && inputBuffer.value !== '')

  const currentSnap = computed<SnapResult | null>(() => {
    if (offsetLocked.value && lockedSnap.value) return lockedSnap.value.snap
    if (!cursor.value) return null
    return snapping.resolve(cursor.value, chainContext(), altHeld.value)
  })

  /**
   * The host wall the first vertex would stand on (spec S2a): a surface snap
   * names its face, a projection onto a reference line takes the cursor's side.
   * Only before the chain starts — after that the segment's direction decides
   * where it meets a wall, and an offset would break its angle.
   */
  const hostPlacement = computed<HostPlacement | null>(() => {
    if (vertices.value.length > 0) return null
    const snap = currentSnap.value
    if (!snap) return null
    const rawCursor =
      offsetLocked.value && lockedSnap.value ? lockedSnap.value.cursor : cursor.value
    if (snap.target?.kind === 'surface') {
      const { wallId, segmentIndex, side } = snap.target
      return placementOn(wallId, segmentIndex, snap.point, () => side)
    }
    if (snap.target === null && snap.attachment) {
      const { wallId, segmentIndex } = snap.attachment
      return placementOn(wallId, segmentIndex, snap.point, (a, b) =>
        rawCursor && cross(sub(b, a), sub(rawCursor, a)) > 0 ? 'right' : 'left',
      )
    }
    return null
  })

  function placementOn(
    wallId: string,
    segmentIndex: number,
    point: Point,
    sideOf: (a: Point, b: Point) => 'left' | 'right',
  ): HostPlacement | null {
    const host = walls.value.find((wall) => wall.id === wallId)
    if (!host) return null
    const a = host.vertices[segmentIndex]
    const b = host.vertices[(segmentIndex + 1) % host.vertices.length]
    if (!a || !b || distance(a, b) <= EPSILON) return null
    const side = sideOf(a, b)
    const u = normalize(sub(b, a))
    return {
      host,
      segmentIndex,
      side,
      t: dot(sub(point, a), u),
      offsetIn: dot(sub(point, a), perpendicular(u)),
      lengthIn: distance(a, b),
    }
  }

  const offsetGaps = computed<HostOffsetGaps | null>(() => {
    const placement = hostPlacement.value
    if (!placement) return null
    return hostOffsetGaps(
      placement.host,
      placement.segmentIndex,
      {
        t: placement.t,
        side: placement.side,
        direction: null,
        thicknessIn: thicknessIn.value,
        reference: reference.value,
      },
      walls.value,
      { anchors: offsetAnchors.value },
    )
  })

  /** The chip a typed offset applies to: the chosen side, or the other when it has none. */
  const activeOffsetSide = computed<'left' | 'right'>(() => {
    const gaps = offsetGaps.value
    if (!gaps || gaps[offsetSide.value]) return offsetSide.value
    return offsetSide.value === 'left' ? 'right' : 'left'
  })

  const preview = computed<WallToolPreview | null>(() => {
    const chain = vertices.value
    const snap = currentSnap.value
    if (chain.length === 0 && !snap) return null

    const point = snap?.point ?? null
    const last = chain.length > 0 ? chain[chain.length - 1] : null
    const segment = last && point ? { a: last, b: point } : null

    let previewChain = alignedChain(chain, point)
    if (snap?.marker === 'close') {
      previewChain = [...closingChain(chain), chain[0]]
    }
    const geometry =
      previewChain.length >= 2
        ? {
            vertices: previewChain,
            thicknessIn: thicknessIn.value,
            reference: reference.value,
          }
        : null
    const rings = geometry ? wallOutline(geometry) : []
    const faces = geometry ? wallFacePolylines(geometry) : null

    return {
      vertices: chain,
      point,
      segment,
      rings,
      chain: previewChain,
      faces,
      lengthLabel: segment
        ? formatFeetInches(distance(segment.a, segment.b), options.displayPrecisionIn?.value)
        : null,
      marker:
        snap && snap.marker && snap.marker !== 'close'
          ? { kind: snap.marker, point: snap.point }
          : null,
      guide: snap?.guide ?? null,
      alignGuide: snap?.alignGuide ?? null,
      alignmentGuides: snap?.alignmentGuides ?? [],
      closePoint: snap?.marker === 'close' ? snap.point : null,
      reference: reference.value,
      thicknessIn: thicknessIn.value,
      chips: offsetGaps.value
        ? anchoredChips(offsetGaps.value, activeOffsetSide.value, (inches) =>
            formatFeetInches(inches, options.displayPrecisionIn?.value),
          )
        : [],
      chipsLocked: offsetLocked.value && offsetGaps.value !== null,
    }
  })

  function setCursor(point: Point | null): void {
    cursor.value = point ? { ...point } : null
  }

  function setAlt(held: boolean): void {
    altHeld.value = held
  }

  function setThickness(value: number): void {
    if (value <= 0) return
    thicknessIn.value = value
    manualOverride = true
  }

  function arm(): void {
    manualOverride = false
    const presets = presetsIn.value
    if (presets.length === 0) return
    thicknessIn.value = hasClosedLoop.value ? presets[presets.length - 1] : presets[0]
  }

  /**
   * The loop-close switch (spec S1d): the moment a chain commit closes a loop,
   * the active exterior preset flips to the interior default — the next wall
   * is almost always a partition. Runs AFTER the wall is committed, so it only
   * ever affects the next wall; an explicit pick since arming, a non-exterior
   * active thickness or an exterior-only preset list leave everything alone.
   */
  function autoSelectInteriorPreset(): void {
    if (manualOverride) return
    const presets = presetsIn.value
    if (presets.length === 0) return
    const exterior = presets[0]
    const interior = presets[presets.length - 1]
    if (Math.abs(thicknessIn.value - exterior) > THICKNESS_TOLERANCE_IN) return
    if (Math.abs(interior - exterior) <= THICKNESS_TOLERANCE_IN) return
    thicknessIn.value = interior
    onAutoPreset?.(interior)
  }

  function setReference(value: WallReference): void {
    reference.value = value
  }

  /** Colour for the next wall; null hands it back to the role default (spec S1f). */
  function setColor(value: string | null): void {
    color.value = value
  }

  function cycleReference(): void {
    const index = REFERENCE_CYCLE.indexOf(reference.value)
    reference.value = REFERENCE_CYCLE[(index + 1) % REFERENCE_CYCLE.length]
  }

  function cycleChipAnchor(side: 'left' | 'right'): void {
    offsetSide.value = side
    offsetAnchors.value = {
      ...offsetAnchors.value,
      [side]: nextDimensionAnchor(offsetAnchors.value[side]),
    }
  }

  function pushVertex(
    point: Point,
    attachment: WallSnapAttachment | null,
    target: SnapTarget | null = null,
  ): void {
    const chain = vertices.value
    const last = chain[chain.length - 1]
    if (last && distance(last, point) <= EPSILON) return
    if (chain.length === 0) {
      startAttachment = attachment
      startTarget = target
    }
    lastAttachment = attachment
    lastTarget = target
    vertices.value = [...chain, { ...point }]
  }

  function onClick(world: Point): void {
    // A click places where it lands: a half-typed offset is dropped with it.
    if (vertices.value.length === 0) clearOffset()
    const snap = snapping.resolve(world, chainContext(), altHeld.value)
    if (snap.marker === 'close') {
      closeChain()
      return
    }
    pushVertex(snap.point, snap.attachment, snap.target)
    // Landing on an existing wall terminates the chain there (spec S3a): the
    // wall has reached existing geometry, no explicit finish needed. A custom
    // guide is construction geometry, not a wall, so it never ends the chain.
    const landedOnWall = snap.marker !== null && snap.marker !== 'guide'
    if (landedOnWall && vertices.value.length >= MIN_COMMIT_VERTICES) {
      finish()
    }
  }

  function onDoubleClick(): void {
    const chain = vertices.value
    if (
      chain.length >= MIN_COMMIT_VERTICES &&
      distance(chain[chain.length - 1], chain[chain.length - 2]) <= snapping.thresholdIn()
    ) {
      // The second click of the double-click placed a stray vertex next to the
      // real chain end (only possible in free-draw); drop it before finishing.
      vertices.value = chain.slice(0, -1)
      lastAttachment = null
      lastTarget = null
    }
    finish()
  }

  /**
   * Vertices of the chain adjusted for closing (spec S1c): a nearly-aligned
   * chain end is nudged onto the alignment line through the start for a
   * single exact closing segment; otherwise an auto-square corner is inserted
   * (angle snap on); Alt closes directly with the chain as placed.
   */
  function closingChain(chain: Point[]): Point[] {
    if (altHeld.value) return chain
    const start = chain[0]
    const last = chain[chain.length - 1]
    const aligned = alignedClose(chain[chain.length - 2], last, start, snapping.thresholdIn())
    if (aligned) return [...chain.slice(0, -1), aligned]
    if (!snapping.settings.angle.value) return chain
    const heading = snapping.direction(last, start, false)
    const solution = autoSquareClose(last, heading, start)
    return solution ? [...chain, solution.corner] : chain
  }

  function closeChain(): void {
    commitWall(closingChain(vertices.value), true)
  }

  function finish(): void {
    const chain = vertices.value
    if (chain.length >= MIN_COMMIT_VERTICES) {
      commitWall(chain, false)
    } else {
      reset()
    }
  }

  /** Whether a surface terminus is the corner where the wall mitres with a separate one. */
  function isBetweenWalls(target: SurfaceEndTarget): boolean {
    return network !== undefined && wallsTurningAt(target, walls.value, network.value).length > 0
  }

  /**
   * The anchor of a captured surface terminus, when the target is one that a wall
   * can continue. At a corner between separate walls the surface turns instead.
   */
  function anchorFor(target: SnapTarget | null): SurfaceAnchor | null {
    if (target?.kind !== 'surface-end' || isBetweenWalls(target)) return null
    const resolved = network?.value.walls.get(target.wallId)
    return resolved ? surfaceAnchor(resolved, target.side, target.end) : null
  }

  /**
   * The chain with any surface continuation applied: an end captured on a
   * wall's surface terminus is offset perpendicular to that surface so the new
   * wall's OWN surface continues it (`docs/WALL_NETWORK.md` §6).
   *
   * Derived rather than written back into `vertices`, so the offset re-solves
   * whenever the direction, thickness or reference side changes, and the record
   * of where the user actually clicked stays intact.
   */
  function alignedChain(chain: readonly Point[], pending: Point | null): Point[] {
    const points = pending ? [...chain, pending] : [...chain]
    if (points.length < 2) return points
    const start = flushAt(startTarget, points[0], points[1])
    if (start) points[0] = start.point
    const end = flushAt(lastTarget, points[points.length - 1], points[points.length - 2])
    if (end) points[points.length - 1] = end.point
    return points
  }

  /**
   * A captured corner, at a bend or between separate walls, as the surface the
   * new wall butts against there, now that its direction is known; `null` when it
   * faces neither, which leaves the end a free point. Every other target passes
   * through.
   */
  function settledTarget(
    target: SnapTarget | null,
    captured: Point,
    neighbour: Point,
  ): SnapTarget | null {
    if (target?.kind === 'surface-end' && network && isBetweenWalls(target)) {
      const surface = endCornerHost(target, walls.value, network.value, sub(neighbour, captured))
      return surface && { kind: 'surface', ...surface }
    }
    if (target?.kind !== 'surface-corner') return target
    const { wallId, side } = target
    const host = walls.value.find((wall) => wall.id === wallId)
    const segmentIndex = host ? cornerHostSegment(host, target, sub(neighbour, captured)) : null
    return segmentIndex === null ? null : { kind: 'surface', wallId, side, segmentIndex }
  }

  /** The flush placement for one captured end, given the neighbour it runs toward. */
  function flushAt(
    target: SnapTarget | null,
    captured: Point,
    neighbour: Point,
  ): FlushPlacement | null {
    const anchor = anchorFor(target)
    if (!anchor) return null
    return flushSpinePoint(anchor, sub(neighbour, captured), thicknessIn.value, reference.value)
  }

  function commitWall(wallVertices: Point[], closed: boolean): void {
    const id = crypto.randomUUID()
    const aligned = alignedChain(wallVertices, null)
    const joints: Joint[] = []
    const startJoint = jointFor(
      id,
      'start',
      settledTarget(startTarget, aligned[0], aligned[1]),
      startAttachment,
      wallVertices.length >= 2 ? flushAt(startTarget, wallVertices[0], wallVertices[1]) : null,
    )
    if (startJoint) joints.push(startJoint)
    if (!closed) {
      const last = wallVertices.length - 1
      const endJoint = jointFor(
        id,
        'end',
        settledTarget(lastTarget, aligned[last], aligned[last - 1]),
        lastAttachment,
        wallVertices.length >= 2
          ? flushAt(lastTarget, wallVertices[last], wallVertices[last - 1])
          : null,
      )
      if (endJoint) joints.push(endJoint)
    }
    commit(
      {
        id,
        vertices: aligned.map((vertex) => ({ ...vertex })),
        thickness_in: thicknessIn.value,
        reference: reference.value,
        closed,
        locked_segments: [],
        color: color.value,
      },
      joints,
    )
    reset()
    if (closed) autoSelectInteriorPreset()
  }

  function commitTypedLength(): void {
    const chain = vertices.value
    const last = chain[chain.length - 1]
    if (!last) return
    const lengthIn = parseFeetInches(inputBuffer.value)
    if (lengthIn === null || lengthIn <= 0) return
    const target = currentSnap.value?.point ?? cursor.value
    if (!target) return
    const dir = snapping.direction(last, target, altHeld.value)
    if (Math.abs(dir.x) <= EPSILON && Math.abs(dir.y) <= EPSILON) return
    pushVertex(add(last, scale(dir, lengthIn)), null)
    inputBuffer.value = ''
  }

  /**
   * Places the first vertex so the active chip reads the typed offset (spec
   * S2a), on the same host line the pending point rides. An offset landing
   * past the host segment is refused, the buffer kept for correction.
   */
  function commitTypedOffset(): void {
    const placement = hostPlacement.value
    const gaps = offsetGaps.value
    const snap = currentSnap.value
    const gap = gaps?.[activeOffsetSide.value]
    const typed = parseFeetInches(inputBuffer.value)
    if (!placement || !gap || !snap || typed === null || typed < 0) return
    const t = hostOffsetT(gap, typed)
    if (t <= 0 || t >= placement.lengthIn) return
    const a = placement.host.vertices[placement.segmentIndex]
    const b = placement.host.vertices[(placement.segmentIndex + 1) % placement.host.vertices.length]
    const u = normalize(sub(b, a))
    const point = add(add(a, scale(u, t)), scale(perpendicular(u), placement.offsetIn))
    const attachment = snap.attachment ? { ...snap.attachment, tIn: t } : null
    pushVertex(point, attachment, snap.target)
    clearOffset()
  }

  /** Drops a typed offset, its frozen point and any anchor picks. */
  function clearOffset(): void {
    inputBuffer.value = ''
    lockedSnap.value = null
    offsetAnchors.value = NEAR_FACE_ANCHORS
  }

  function handleKey(key: string): boolean {
    if (key === 'Alt') {
      altHeld.value = true
      return true
    }
    if (key === 'Tab') {
      if (offsetGaps.value) {
        offsetSide.value = activeOffsetSide.value === 'left' ? 'right' : 'left'
      } else {
        cycleReference()
      }
      return true
    }
    if (key.toLowerCase() === DIMENSION_ANCHOR_KEY && offsetGaps.value) {
      cycleChipAnchor(activeOffsetSide.value)
      return true
    }
    if (key === 'Escape') {
      if (inputBuffer.value !== '') {
        inputBuffer.value = ''
        return true
      }
      if (vertices.value.length > 0) {
        finish()
        return true
      }
      return false
    }
    if (key === 'Enter') {
      if (inputBuffer.value !== '') {
        if (vertices.value.length > 0) commitTypedLength()
        else commitTypedOffset()
        return true
      }
      if (vertices.value.length > 0) {
        finish()
        return true
      }
      return false
    }
    if (key === 'Backspace') {
      if (inputBuffer.value === '') return false
      inputBuffer.value = inputBuffer.value.slice(0, -1)
      return true
    }
    if (BUFFER_CHAR_PATTERN.test(key) && (vertices.value.length > 0 || offsetGaps.value)) {
      if (key === ' ' && inputBuffer.value === '') return false
      if (
        vertices.value.length === 0 &&
        inputBuffer.value === '' &&
        currentSnap.value &&
        cursor.value
      ) {
        lockedSnap.value = { snap: currentSnap.value, cursor: { ...cursor.value } }
      }
      inputBuffer.value += key
      return true
    }
    return false
  }

  function reset(): void {
    vertices.value = []
    clearOffset()
    startAttachment = null
    lastAttachment = null
    startTarget = null
    lastTarget = null
  }

  function cancel(): void {
    reset()
  }

  function deactivate(): void {
    reset()
    altHeld.value = false
    cursor.value = null
  }

  return {
    thicknessIn,
    reference,
    color,
    inputBuffer,
    isDrawing,
    preview,
    setCursor,
    setAlt,
    setThickness,
    setReference,
    setColor,
    cycleReference,
    cycleChipAnchor,
    onClick,
    onDoubleClick,
    handleKey,
    cancel,
    deactivate,
    arm,
  }
}

type SurfaceEndTarget = Extract<SnapTarget, { kind: 'surface-end' }>

/** Where the first vertex would stand on a host wall segment (spec S2a). */
interface HostPlacement {
  host: Wall
  segmentIndex: number
  /** The host face it stands on, as a side of the host segment's travel. */
  side: 'left' | 'right'
  /** Inches along the host segment's reference line. */
  t: number
  /** Signed offset of the host line it rides (reference or a face), positive left of travel. */
  offsetIn: number
  lengthIn: number
}

/**
 * The relation to record for one end of a new wall (`docs/WALL_NETWORK.md` §6).
 *
 * A captured wall END makes a corner — the two spines meet, so their faces
 * mitre. A captured SURFACE makes a T, with the endpoint already sitting on the
 * surface rather than reaching to the host's spine; a corner at a bend or
 * between separate walls arrives here already settled as one of the surfaces. A
 * captured surface TERMINUS makes a shared surface, which is what lets a thinner
 * wall continue a thicker one as a single wall; that one needs `placement`, since which of the new
 * wall's surfaces is shared depends on the direction it runs. A spine
 * projection with no surface target is still a T, from the pre-network path.
 */
function jointFor(
  wallId: string,
  end: WallEnd,
  target: SnapTarget | null,
  attachment: WallSnapAttachment | null,
  placement: FlushPlacement | null,
): Joint | null {
  if (target?.kind === 'surface-end') {
    if (!placement) return null
    const host = { wall_id: target.wallId, end: target.end }
    const own = { wall_id: wallId, end }
    return {
      id: flushJointId(host, own),
      kind: 'flush',
      a: { ref: host, side: target.side },
      b: { ref: own, side: placement.side },
    }
  }
  if (target?.kind === 'wall-end') {
    const ends = [
      { wall_id: target.wallId, end: target.end },
      { wall_id: wallId, end },
    ]
    return { id: cornerJointId(ends), kind: 'corner', ends, rule: 'miter' }
  }
  if (target?.kind === 'surface') {
    const own = { wall_id: wallId, end }
    const host = { wall_id: target.wallId, segment_index: target.segmentIndex }
    return { id: teeJointId(own, host), kind: 'tee', end: own, host }
  }
  if (attachment) return teeJoint(wallId, end, attachment)
  return null
}

/**
 * The T relation for a projection snap (`docs/WALL_NETWORK.md` §3).
 *
 * Only the host SEGMENT is recorded, not how far along it: the position is the
 * endpoint's own coordinates, and storing it twice would be a second source of
 * truth that can disagree.
 */
function teeJoint(wallId: string, end: WallEnd, attachment: WallSnapAttachment): TeeJoint {
  const own = { wall_id: wallId, end }
  const host = { wall_id: attachment.wallId, segment_index: attachment.segmentIndex }
  return { id: teeJointId(own, host), kind: 'tee', end: own, host }
}
