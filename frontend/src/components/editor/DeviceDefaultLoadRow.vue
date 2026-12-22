<script setup lang="ts">
import { RotateCcw } from 'lucide-vue-next'
import { ref, watch } from 'vue'

import type { DevicesAtLoad } from '@/engine/deviceDefaults'

const props = defineProps<{
  /** The device type's name. */
  label: string
  /** The default load in force for the type. */
  loadW: number
  /** The built-in default a reset returns to. */
  catalogLoadW: number
  /** Whether the plan sets its own default for the type. */
  overridden: boolean
  /** Placed devices of the type drawing another load, by load. */
  others: readonly DevicesAtLoad[]
}>()

const emit = defineEmits<{
  /** A new default; `null` returns to the catalog's. */
  'set-default': [loadW: number | null]
  /** Gives the default to the placed devices now drawing `fromLoadW`. */
  'apply-default': [fromLoadW: number]
}>()

// Vue casts a `v-model` bound to `type="number"` to a number once the text parses.
const draft = ref<string | number>(props.loadW)
const invalid = ref(false)
const input = ref<HTMLInputElement | null>(null)

function commit(): void {
  const text = String(draft.value).trim()
  const parsed = text === '' ? null : Number(text)
  invalid.value =
    input.value?.validity.badInput === true ||
    (parsed !== null && !(Number.isFinite(parsed) && parsed >= 0))
  if (invalid.value) return
  const nextW = parsed ?? props.catalogLoadW
  draft.value = nextW
  if (nextW !== props.loadW) emit('set-default', parsed)
}

watch(
  () => props.loadW,
  (loadW) => {
    draft.value = loadW
    invalid.value = false
  },
)
</script>

<template>
  <li class="flex flex-col gap-1">
    <div class="flex items-center gap-1.5">
      <span class="text-ink flex-1">{{ label }}</span>
      <button
        v-if="overridden"
        type="button"
        class="text-ink-faint hover:text-ink rounded p-1 transition-colors"
        :aria-label="`Reset ${label} to the catalog default, ${catalogLoadW} W`"
        :title="`Reset to the catalog default, ${catalogLoadW} W`"
        @click="emit('set-default', null)"
      >
        <RotateCcw :size="12" aria-hidden="true" />
      </button>
      <input
        ref="input"
        v-model="draft"
        type="number"
        min="0"
        step="any"
        :placeholder="String(catalogLoadW)"
        :aria-label="`Default load of ${label} in watts`"
        :aria-invalid="invalid"
        class="border-line focus:border-accent w-20 rounded-md border px-2 py-1 text-right tabular-nums outline-none"
        @keydown.enter.prevent="commit"
        @blur="commit"
      />
      <span class="text-ink-muted">W</span>
    </div>
    <p v-if="invalid" role="alert" class="text-danger">Enter 0 W or more.</p>
    <div v-if="others.length > 0" class="flex flex-wrap items-center gap-1">
      <span class="text-ink-muted">Apply {{ loadW }} W to existing:</span>
      <button
        v-for="group in others"
        :key="group.loadW"
        type="button"
        class="border-line text-ink-muted hover:text-ink hover:border-accent rounded-md border px-1.5 py-0.5 tabular-nums transition-colors"
        :aria-label="`Apply ${loadW} W to existing ${label}: ${group.count} at ${group.loadW} W`"
        @click="emit('apply-default', group.loadW)"
      >
        {{ group.count }} at {{ group.loadW }} W
      </button>
    </div>
  </li>
</template>
