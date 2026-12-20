<script setup lang="ts">
import { CloudOff, RefreshCw, TriangleAlert } from 'lucide-vue-next'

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
}>()

const CONFLICT_EXPLANATION =
  'This plan was changed outside the editor while you had unsaved edits here. ' +
  'Nothing is saved until you choose a version.'
</script>

<template>
  <section
    v-if="state === 'conflict'"
    role="alert"
    aria-label="Plan changed outside the editor"
    class="bg-accent-soft text-ink flex min-w-0 items-center gap-1.5 rounded-md py-0.5 pr-0.5 pl-2 text-xs"
  >
    <TriangleAlert :size="13" class="text-accent shrink-0" aria-hidden="true" />
    <span class="truncate" :title="CONFLICT_EXPLANATION">
      changed outside the editor<span class="sr-only">. {{ CONFLICT_EXPLANATION }}</span>
    </span>
    <span v-if="error" class="text-danger max-w-48 truncate" :title="error">{{ error }}</span>
    <button
      type="button"
      class="bg-accent hover:bg-accent-strong shrink-0 rounded px-1.5 py-0.5 font-semibold text-white disabled:opacity-50"
      title="Show the version saved elsewhere; your unsaved edits here are discarded"
      :disabled="busy"
      @click="emit('load')"
    >
      Load the other version
    </button>
    <button
      type="button"
      class="hover:bg-surface shrink-0 rounded px-1.5 py-0.5 disabled:opacity-50"
      title="Save your version over the one saved elsewhere"
      :disabled="busy"
      @click="emit('keep')"
    >
      Keep mine
    </button>
  </section>

  <span
    v-else-if="state === 'reloaded'"
    role="status"
    class="text-accent flex min-w-0 items-center gap-1 text-xs"
    title="The plan was saved outside the editor and reloaded. Undo history starts over from here."
  >
    <RefreshCw :size="13" class="shrink-0" aria-hidden="true" />
    <span class="truncate">updated from outside · undo history starts over</span>
  </span>

  <span
    v-else-if="error"
    role="status"
    class="text-ink-faint flex min-w-0 items-center gap-1 text-xs"
    :title="`Cannot check for changes saved outside the editor: ${error}`"
  >
    <CloudOff :size="13" class="shrink-0" aria-hidden="true" />
    <span class="truncate">outside changes unchecked</span>
    <span class="sr-only">: {{ error }}</span>
  </span>
</template>
