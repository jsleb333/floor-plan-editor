<script setup lang="ts">
import DisplayPrecisionSelect from '@/components/DisplayPrecisionSelect.vue'
import { usePreferencesStore } from '@/stores/preferences'
import { GRID_SIZE_CHOICES_IN } from '@/utils/grid'
import { formatInches } from '@/utils/units'

const preferences = usePreferencesStore()

function setDisplayPrecision(precisionIn: number | null): void {
  if (precisionIn !== null) preferences.displayPrecisionIn = precisionIn
}
</script>

<template>
  <section class="flex flex-col gap-4 text-xs">
    <header>
      <h3 class="text-ink text-sm font-semibold">App preferences</h3>
      <p class="text-ink-muted mt-0.5">Kept in this browser and used by every plan.</p>
    </header>

    <label class="block">
      <span class="text-ink font-semibold">Default display precision</span>
      <p class="text-ink-muted mt-0.5 mb-1">For plans that don't set their own.</p>
      <DisplayPrecisionSelect
        :model-value="preferences.displayPrecisionIn"
        aria-label="Default display precision"
        @update:model-value="setDisplayPrecision"
      />
    </label>

    <label class="block">
      <span class="text-ink font-semibold">Grid size</span>
      <p class="text-ink-muted mt-0.5 mb-1">Spacing of the grid lines and of grid snapping.</p>
      <select
        v-model="preferences.gridSizeIn"
        aria-label="Grid size"
        class="border-line focus:border-accent w-full rounded-md border bg-transparent px-2 py-1 outline-none"
      >
        <option v-for="choice in GRID_SIZE_CHOICES_IN" :key="choice" :value="choice">
          {{ formatInches(choice) }}
        </option>
      </select>
    </label>
  </section>
</template>
