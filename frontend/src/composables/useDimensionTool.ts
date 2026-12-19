import { computed, ref, shallowRef } from 'vue'
import type { ComputedRef, Ref, ShallowRef } from 'vue'

import type { Dimension, DimensionAnchor, Point, Wall } from '@/types/plan'
import { EPSILON, dimensionAnchorAt, distance } from '@/utils/geometry'
import type { AlignmentGuide, ResolvedNetwork } from '@/utils/geometry'

import type { SnapMarkerKind, SnapResult, UseSnappingReturn } from './useSnapping'

/** Default side offset of a freshly placed dimension line (spec S8). */
export const DEFAULT_DIMENSION_OFFSET_IN = 12
/** Placeholder id of the preview dimension (never committed). */
const PREVIEW_ID = 'dimension-preview'
/** The snap markers that land on wall geometry, so the end can anchor to it (spec S8). */
const WALL_MARKERS: ReadonlySet<SnapMarkerKind> = new Set([
  'endpoint',
  'surface',
  'midpoint',
  'projection',
])

/** A placed dimension end: where it is, and the wall geometry it follows, if any. */
export interface DimensionEnd {
  point: Point
  anchor: DimensionAnchor | null
}

/**
 * The end a snap places (spec S8): anchored to the wall feature it landed on
 * when the snap was a wall snap, free otherwise. A guide crossing or a grid
 * point that merely happens to lie on a wall stays free: the user aimed at the
 * guide or the grid, not at the wall.
 *
 * @param snap The resolved snap of the click.
 * @param walls The document walls.
 * @param network The resolved wall network, for face corners; without it an end
 *   can only anchor to vertices and reference lines.
 */
export function dimensionEndFor(
  snap: SnapResult,
  walls: readonly Wall[],
  network?: ResolvedNetwork,
): DimensionEnd {
  const onWall = snap.marker !== null && WALL_MARKERS.has(snap.marker)
  return {
    point: { ...snap.point },
    anchor: onWall ? dimensionAnchorAt(snap.point, walls, network) : null,
  }
}

/** Everything the layer needs to visualize the pending dimension (spec E6). */
export interface DimensionToolPreview {
  /** The pending annotation once the first point is placed. */
  dimension: Dimension | null
  /** First committed anchor, shown as soon as it is placed. */
  start: Point | null
  /** Snapped cursor point (the anchor the next click would place). */
  point: Point | null
  marker: { kind: SnapMarkerKind; point: Point } | null
  /** Alignment guides through nearby geometry anchors when `point` snapped onto them (spec S1e). */
  alignmentGuides: readonly AlignmentGuide[]
}

export interface UseDimensionToolOptions {
  /** Shared snap engine (endpoints / midpoints / projections / grid, spec S8). */
  snapping: UseSnappingReturn
  /** Current walls of the document, which the placed ends may anchor to. */
  walls: Ref<readonly Wall[]>
  /** The resolved wall network, where the face corners an end may anchor to live. */
  network: Ref<ResolvedNetwork>
  /** Receives each finished dimension; the caller dispatches the store command. */
  commit: (dimension: Dimension) => void
}

export interface UseDimensionToolReturn {
  preview: ComputedRef<DimensionToolPreview | null>
  isDrawing: ComputedRef<boolean>
  setCursor: (point: Point | null) => void
  setAlt: (held: boolean) => void
  onClick: (world: Point) => void
  /** Routes a key press to the tool; Escape cancels the pending first point (spec E4). */
  handleKey: (key: string) => boolean
  /** Cancels the pending state and clears modifier state (on tool switch). */
  deactivate: () => void
}

/**
 * Dimension annotation tool (spec S8): two snapped clicks define the measured
 * points `p1`/`p2`; a preview line follows the cursor in between; the commit
 * takes the default side offset, adjustable afterwards by dragging or in the
 * Inspector. An end whose click snapped to a wall vertex, corner, face or
 * reference line records that geometry as its anchor, so the dimension follows
 * the wall from then on; any other end is a free point.
 *
 * Headless by design: all inputs are injected and interaction arrives via
 * methods, so the machine is testable without a DOM.
 */
export function useDimensionTool(options: UseDimensionToolOptions): UseDimensionToolReturn {
  const { snapping, walls, network, commit } = options

  const first: ShallowRef<DimensionEnd | null> = shallowRef(null)
  const cursor: ShallowRef<Point | null> = shallowRef(null)
  const altHeld = ref(false)

  const isDrawing = computed(() => first.value !== null)

  const preview = computed<DimensionToolPreview | null>(() => {
    const start = first.value?.point ?? null
    if (!cursor.value && !start) return null
    const snap = cursor.value ? snapping.resolve(cursor.value, null, altHeld.value) : null
    const point = snap?.point ?? null
    const dimension: Dimension | null =
      start && point && distance(start, point) > EPSILON
        ? {
            id: PREVIEW_ID,
            p1: start,
            p2: point,
            offset_in: DEFAULT_DIMENSION_OFFSET_IN,
            anchor1: null,
            anchor2: null,
          }
        : null
    return {
      dimension,
      start,
      point,
      marker: snap?.marker && point ? { kind: snap.marker, point } : null,
      alignmentGuides: snap?.alignmentGuides ?? [],
    }
  })

  function setCursor(point: Point | null): void {
    cursor.value = point ? { ...point } : null
  }

  function setAlt(held: boolean): void {
    altHeld.value = held
  }

  function onClick(world: Point): void {
    const end = dimensionEndFor(
      snapping.resolve(world, null, altHeld.value),
      walls.value,
      network.value,
    )
    const start = first.value
    if (!start) {
      first.value = end
      return
    }
    if (distance(start.point, end.point) <= EPSILON) return
    commit({
      id: crypto.randomUUID(),
      p1: start.point,
      p2: end.point,
      offset_in: DEFAULT_DIMENSION_OFFSET_IN,
      anchor1: start.anchor,
      anchor2: end.anchor,
    })
    first.value = null
  }

  function handleKey(key: string): boolean {
    if (key === 'Alt') {
      altHeld.value = true
      return isDrawing.value
    }
    if (key === 'Escape' && first.value) {
      first.value = null
      return true
    }
    return false
  }

  function deactivate(): void {
    first.value = null
    cursor.value = null
    altHeld.value = false
  }

  return { preview, isDrawing, setCursor, setAlt, onClick, handleKey, deactivate }
}
