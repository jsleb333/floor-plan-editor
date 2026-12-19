<script setup lang="ts">
import { RefreshCw, TriangleAlert, X } from 'lucide-vue-next'

import type { OutsideChange } from '@/stores/editor'

defineProps<{
  state: OutsideChange
  /** A resolve in flight: the choices are disabled until it settles. */
  busy: boolean
  /** Why the last resolve or check failed, or `null`. */
  error: string | null
}>()

const emit = defineEmits<{
  load: []
  keep: []
  dismiss: []
}>()
</script>

<template>
  <section
    v-if="state === 'conflict'"
    role="alert"
    aria-label="Plan changed outside the editor"
    class="border-line bg-accent-soft text-ink flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2 text-xs"
  >
    <TriangleAlert :size="14" class="text-accent shrink-0" aria-hidden="true" />
    <p class="min-w-0 flex-1">
      <strong class="font-semibold">This plan was changed outside the editor</strong>
      while you had unsaved edits here. Nothing is saved until you choose a version.
      <span v-if="error" class="text-danger">{{ error }}</span>
    </p>
    <button
      type="button"
      class="bg-accent hover:bg-accent-strong rounded-md px-2 py-1 font-semibold text-white disabled:opacity-50"
      title="Show the version saved elsewhere; your unsaved edits here are discarded"
      :disabled="busy"
      @click="emit('load')"
    >
      Load the other version
    </button>
    <button
      type="button"
      class="border-line hover:bg-surface rounded-md border px-2 py-1 disabled:opacity-50"
      title="Save your version over the one saved elsewhere"
      :disabled="busy"
      @click="emit('keep')"
    >
      Keep mine
    </button>
  </section>

  <section
    v-else-if="state === 'reloaded'"
    role="status"
    aria-label="Plan updated from outside the editor"
    class="border-line bg-accent-soft text-ink flex shrink-0 items-center gap-2 border-b px-3 py-2 text-xs"
  >
    <RefreshCw :size="14" class="text-accent shrink-0" aria-hidden="true" />
    <p class="min-w-0 flex-1">
      <strong class="font-semibold">Updated with changes saved outside the editor.</strong>
      Undo history starts over from here.
    </p>
    <button
      type="button"
      class="hover:bg-accent/10 shrink-0 rounded p-1 transition-colors"
      aria-label="Dismiss the update notice"
      @click="emit('dismiss')"
    >
      <X :size="14" aria-hidden="true" />
    </button>
  </section>

  <p
    v-else-if="error"
    role="status"
    class="border-line text-ink-muted shrink-0 border-b px-3 py-1 text-xs"
  >
    Cannot check for changes saved outside the editor: {{ error }}
  </p>
</template>
