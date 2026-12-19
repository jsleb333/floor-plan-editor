import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { Ref } from 'vue'

/**
 * How often an open editor looks for saves it did not make (the plan CLI,
 * another tab). Each look reads one small revision number.
 */
export const OUTSIDE_CHANGE_POLL_MS = 2000

/**
 * Runs `check` every {@link OUTSIDE_CHANGE_POLL_MS} while the host component is
 * mounted and its tab visible, and at once when the window regains focus or the
 * tab becomes visible again: the moments a change made elsewhere is likeliest
 * to be waiting.
 *
 * @param check Looks for an outside change; the editor store's `checkForOutsideChange`.
 * @returns `error`, the last check's failure message, cleared by the next success.
 */
export function useOutsideChangeWatch(check: () => Promise<void>): {
  error: Ref<string | null>
} {
  const error = ref<string | null>(null)
  let timer: ReturnType<typeof setInterval> | null = null

  async function run(): Promise<void> {
    if (document.hidden) return
    try {
      await check()
      error.value = null
    } catch (failure) {
      error.value = failure instanceof Error ? failure.message : 'The check failed.'
    }
  }

  function onVisibilityChange(): void {
    void run()
  }

  function onFocus(): void {
    void run()
  }

  onMounted(() => {
    timer = setInterval(() => void run(), OUTSIDE_CHANGE_POLL_MS)
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibilityChange)
  })

  onBeforeUnmount(() => {
    if (timer) clearInterval(timer)
    window.removeEventListener('focus', onFocus)
    document.removeEventListener('visibilitychange', onVisibilityChange)
  })

  return { error }
}
