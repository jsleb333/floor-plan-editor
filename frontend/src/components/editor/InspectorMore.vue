<script setup lang="ts">
import { computed } from 'vue'

import { usePreferencesStore } from '@/stores/preferences'

const props = defineProps<{
  /** What is set among the fields inside, named in the summary while they are collapsed. */
  setValues: readonly string[]
}>()

const preferences = usePreferencesStore()

const expanded = computed(() => preferences.isExpanded('inspector-more'))
const collapsedSummary = computed(() =>
  expanded.value || props.setValues.length === 0 ? null : `(${props.setValues.join(' · ')})`,
)

function handleToggle(event: Event): void {
  if (!(event.target instanceof HTMLDetailsElement)) return
  preferences.setExpanded('inspector-more', event.target.open)
}
</script>

<template>
  <details :open="expanded" @toggle="handleToggle">
    <summary class="text-ink cursor-pointer font-semibold">
      More
      <span v-if="collapsedSummary" class="text-ink-muted font-normal">{{ collapsedSummary }}</span>
    </summary>
    <div class="mt-3 flex flex-col gap-4">
      <slot />
    </div>
  </details>
</template>
