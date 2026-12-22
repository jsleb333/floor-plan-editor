import { onScopeDispose, shallowRef, watch } from 'vue'
import type { Ref, ShallowRef } from 'vue'

import type { SegmentEditRefusal } from '@/engine/wallSegments'

/** How long a refused segment edit stays explained. */
const REFUSAL_TIMEOUT_MS = 6000

export interface UseSegmentRefusalOptions {
  /** The wall whose segments are being edited; a refusal does not outlive it. */
  wallId: Ref<string | null>
  /** Highlights the blocking locks on the canvas (spec S3b). */
  flash: (wallId: string, segments: number[]) => void
}

export interface UseSegmentRefusalReturn {
  /** The refusal the Inspector shows, or null. */
  refusal: Readonly<ShallowRef<SegmentEditRefusal | null>>
  /** Reports the outcome of a segment edit: a refusal, or null for one that went through. */
  report: (refusal: SegmentEditRefusal | null) => void
}

/**
 * The one way a refused segment edit reaches the user (specs S3b/S3c), whether
 * the length was typed in the Inspector or on the canvas: the message in the
 * Inspector, and the locks in the way flashed on the canvas.
 */
export function useSegmentRefusal(options: UseSegmentRefusalOptions): UseSegmentRefusalReturn {
  const refusal = shallowRef<SegmentEditRefusal | null>(null)
  let timer: ReturnType<typeof setTimeout> | null = null

  function show(next: SegmentEditRefusal | null): void {
    refusal.value = next
    if (timer) clearTimeout(timer)
    timer = next ? setTimeout(() => show(null), REFUSAL_TIMEOUT_MS) : null
  }

  function report(next: SegmentEditRefusal | null): void {
    show(next)
    const wallId = options.wallId.value
    if (next && next.blockingSegments.length > 0 && wallId !== null) {
      options.flash(wallId, next.blockingSegments)
    }
  }

  watch(options.wallId, () => show(null))
  onScopeDispose(() => show(null))

  return { refusal, report }
}
