<script setup lang="ts">
import { computed } from 'vue'

import { DISPLAY_PRECISION_CHOICES_IN, formatInches } from '@/utils/units'

const props = defineProps<{
  /**
   * The selected precision in inches (spec §5.9): 1, 1/2, 1/4 or 1/8, or `null`
   * to follow the app preference.
   */
  modelValue: number | null
  /** The app preference; when given, following it is offered as the first choice. */
  appPrecisionIn?: number
}>()

const emit = defineEmits<{
  'update:modelValue': [precisionIn: number | null]
}>()

/** Option value standing for "follow the app preference". */
const FOLLOW_APP_VALUE = ''

/** The standard choices, plus the current value when it is non-standard. */
const choices = computed<readonly number[]>(() =>
  props.modelValue === null || DISPLAY_PRECISION_CHOICES_IN.includes(props.modelValue)
    ? DISPLAY_PRECISION_CHOICES_IN
    : [...DISPLAY_PRECISION_CHOICES_IN, props.modelValue],
)

function handleChange(event: Event): void {
  if (!(event.target instanceof HTMLSelectElement)) return
  const { value } = event.target
  emit('update:modelValue', value === FOLLOW_APP_VALUE ? null : Number.parseFloat(value))
}
</script>

<template>
  <select
    :value="modelValue === null ? FOLLOW_APP_VALUE : String(modelValue)"
    aria-label="Display precision"
    class="border-line focus:border-accent w-full rounded-md border bg-transparent px-2 py-1 outline-none"
    @change="handleChange"
  >
    <option v-if="appPrecisionIn !== undefined" :value="FOLLOW_APP_VALUE">
      App preference ({{ formatInches(appPrecisionIn, appPrecisionIn) }})
    </option>
    <option v-for="choice in choices" :key="choice" :value="String(choice)">
      {{ formatInches(choice, choice) }}
    </option>
  </select>
</template>
