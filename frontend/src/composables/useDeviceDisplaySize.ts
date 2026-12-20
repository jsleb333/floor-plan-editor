import { computed, ref, watch } from 'vue'
import type { ComputedRef, Ref } from 'vue'

const STORAGE_KEY = 'floor-plan:device-display-size'

/** The size factors the status-bar stepper walks through; 1 is the default size. */
export const DEVICE_DISPLAY_SIZES = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3] as const
export const DEFAULT_DEVICE_DISPLAY_SIZE = 1

export interface UseDeviceDisplaySizeReturn {
  /** Current size factor, one of `DEVICE_DISPLAY_SIZES`. */
  size: Ref<number>
  canIncrease: ComputedRef<boolean>
  canDecrease: ComputedRef<boolean>
  /** Steps to the next larger size, if any. */
  increase: () => void
  /** Steps to the next smaller size, if any. */
  decrease: () => void
  /** Returns to the default size. */
  reset: () => void
}

function readStored(): number | null {
  try {
    const raw = Number(window.localStorage.getItem(STORAGE_KEY))
    return DEVICE_DISPLAY_SIZES.find((size) => size === raw) ?? null
  } catch {
    return null
  }
}

/**
 * The on-screen size of device pictograms (spec D4), a display preference
 * persisted in localStorage like the snap toggles. It multiplies the
 * zoom-damped legibility scale (`deviceScreenScale`), so it still combines with
 * the zoom; it never changes the document or the exports, which draw devices
 * at true size.
 */
export function useDeviceDisplaySize(): UseDeviceDisplaySizeReturn {
  const size = ref(readStored() ?? DEFAULT_DEVICE_DISPLAY_SIZE)
  const index = computed(() => DEVICE_DISPLAY_SIZES.findIndex((step) => step === size.value))
  const canIncrease = computed(() => index.value < DEVICE_DISPLAY_SIZES.length - 1)
  const canDecrease = computed(() => index.value > 0)

  function increase(): void {
    const next = DEVICE_DISPLAY_SIZES[index.value + 1]
    if (next !== undefined) size.value = next
  }

  function decrease(): void {
    const previous = DEVICE_DISPLAY_SIZES[index.value - 1]
    if (previous !== undefined) size.value = previous
  }

  function reset(): void {
    size.value = DEFAULT_DEVICE_DISPLAY_SIZE
  }

  watch(size, (value) => window.localStorage.setItem(STORAGE_KEY, String(value)))

  return { size, canIncrease, canDecrease, increase, decrease, reset }
}
