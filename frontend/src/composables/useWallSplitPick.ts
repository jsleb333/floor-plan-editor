import { computed, ref, shallowRef } from 'vue'
import type { ComputedRef, Ref } from 'vue'

import type { WallSplitPoint } from '@/engine/commands'
import { planSplitWall } from '@/engine/wallSplitJoin'
import type { PlanDocument, Point, Wall } from '@/types/plan'
import {
  add,
  distance,
  normalize,
  perpendicular,
  projectPointOnSegment,
  scale,
  sub,
  wallFaceOffsets,
  wallSegmentCount,
  wallSegmentSpan,
} from '@/utils/geometry'

/** How far outside the wall body (screen px) the cursor still picks a cut on it. */
const PICK_MARGIN_PX = 8

/** A cut within this many screen px of a splittable vertex is a cut at that vertex. */
const VERTEX_SNAP_PX = 10

/** Id the dry-run plan gives the second piece; it never reaches the document. */
const PREVIEW_WALL_ID = 'split-preview'

/** A cut the user is about to make, as the canvas previews it (spec E6). */
export interface WallSplitTarget {
  wallId: string
  at: WallSplitPoint
  /** Where the cut meets the reference line. */
  point: Point
  /** The cut drawn across the body, face to face; `null` at a vertex, which is marked instead. */
  tick: { a: Point; b: Point } | null
  /** Why the split would be refused, or `null` when committing it splits here. */
  refusal: string | null
}

export interface UseWallSplitPickOptions {
  /** The open document (reactive to every mutation). */
  document: Ref<PlanDocument | null>
  /** Current screen pixels per world inch, for the pick and snap radii. */
  pixelsPerInch: Ref<number>
}

export interface UseWallSplitPickReturn {
  /** The wall a canvas click would split, armed from the Inspector or with K. */
  armedWallId: Ref<string | null>
  /** What committing now would do: the pinned Inspector preview, else the cut under the cursor. */
  target: ComputedRef<WallSplitTarget | null>
  arm(wallId: string): void
  disarm(): void
  setCursor(point: Point | null): void
  /** Pins a preview from the Inspector (hovering "split at vertex N"); `null` releases it. */
  preview(wallId: string, at: WallSplitPoint | null): void
}

/**
 * The vertices a wall can be split at (spec S3): every vertex of a closed
 * wall, which opens there; the interior vertices of an open one (its ends are
 * already ends, and an open wall folded back onto its start keeps that fold).
 */
export function splittableVertices(wall: Wall): number[] {
  const count = wall.vertices.length
  const indices: number[] = []
  const [first, last] = wall.closed ? [0, count - 1] : [1, count - 2]
  for (let i = first; i <= last; i++) indices.push(i)
  return indices
}

/**
 * The split-point picker (spec S3): while a wall is armed, the cursor's foot on
 * that wall's reference line is the cut, snapped to a nearby vertex, and the
 * preview says before the click whether the engine would refuse it and why.
 * Headless: the page routes canvas clicks here and commits `target`.
 */
export function useWallSplitPick(options: UseWallSplitPickOptions): UseWallSplitPickReturn {
  const armedWallId = ref<string | null>(null)
  const cursor = shallowRef<Point | null>(null)
  const pinned = shallowRef<{ wallId: string; at: WallSplitPoint } | null>(null)

  function wallById(id: string): Wall | null {
    return options.document.value?.walls.find((wall) => wall.id === id) ?? null
  }

  function cutUnder(wall: Wall, point: Point): WallSplitPoint | null {
    let best: { segment: number; t: number; distance: number; foot: Point } | null = null
    for (let i = 0; i < wallSegmentCount(wall); i++) {
      const span = wallSegmentSpan(wall, i)
      if (!span) continue
      const projection = projectPointOnSegment(point, span.a, span.b)
      if (best === null || projection.distance < best.distance) {
        best = {
          segment: i,
          t: projection.t * span.lengthIn,
          distance: projection.distance,
          foot: projection.point,
        }
      }
    }
    if (!best) return null
    const pixelsPerInch = options.pixelsPerInch.value
    const halfBody = Math.max(
      ...wallFaceOffsets(wall.reference, wall.thickness_in).map((offset) => Math.abs(offset)),
    )
    if (best.distance > halfBody + PICK_MARGIN_PX / pixelsPerInch) return null
    const foot = best.foot
    const vertex = splittableVertices(wall).find(
      (index) => distance(wall.vertices[index], foot) <= VERTEX_SNAP_PX / pixelsPerInch,
    )
    if (vertex !== undefined) return { vertex_index: vertex }
    return { segment_index: best.segment, t: best.t }
  }

  function describe(wall: Wall, at: WallSplitPoint): WallSplitTarget | null {
    const document = options.document.value
    if (!document) return null
    const plan = planSplitWall(document, {
      type: 'splitWall',
      wallId: wall.id,
      at,
      newWallId: PREVIEW_WALL_ID,
    })
    const refusal = plan.ok ? null : plan.reason
    if ('vertex_index' in at) {
      const point = wall.vertices[at.vertex_index]
      return point ? { wallId: wall.id, at, point, tick: null, refusal } : null
    }
    const span = wallSegmentSpan(wall, at.segment_index)
    if (!span) return null
    const direction = normalize(sub(span.b, span.a))
    const point = add(span.a, scale(direction, at.t))
    const [leftOffset, rightOffset] = wallFaceOffsets(wall.reference, wall.thickness_in)
    const across = perpendicular(direction)
    return {
      wallId: wall.id,
      at,
      point,
      tick: { a: add(point, scale(across, leftOffset)), b: add(point, scale(across, rightOffset)) },
      refusal,
    }
  }

  const target = computed<WallSplitTarget | null>(() => {
    if (pinned.value) {
      const wall = wallById(pinned.value.wallId)
      return wall ? describe(wall, pinned.value.at) : null
    }
    const point = cursor.value
    const wall = armedWallId.value === null ? null : wallById(armedWallId.value)
    if (!wall || !point) return null
    const at = cutUnder(wall, point)
    return at ? describe(wall, at) : null
  })

  function arm(wallId: string): void {
    armedWallId.value = wallId
  }

  function disarm(): void {
    armedWallId.value = null
  }

  function setCursor(point: Point | null): void {
    cursor.value = point
  }

  function preview(wallId: string, at: WallSplitPoint | null): void {
    pinned.value = at === null ? null : { wallId, at }
  }

  return { armedWallId, target, arm, disarm, setCursor, preview }
}
