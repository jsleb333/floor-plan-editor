<script setup lang="ts">
import { computed } from 'vue'

import DeviceDefaultLoadRow from '@/components/editor/DeviceDefaultLoadRow.vue'
import { catalogEntry, DEVICE_TYPES, effectiveDefaultLoad, isPoweredType } from '@/devices/catalog'
import { devicesAtOtherLoads } from '@/engine/deviceDefaults'
import { useEditorStore } from '@/stores/editor'
import { usePreferencesStore } from '@/stores/preferences'
import type { DeviceType } from '@/types/plan'

const editorStore = useEditorStore()
const preferences = usePreferencesStore()

const rows = computed(() => {
  void editorStore.documentVersion
  const plan = editorStore.document
  if (!plan) return []
  return DEVICE_TYPES.filter(isPoweredType).map((type) => {
    const { label, default_load_w: catalogLoadW } = catalogEntry(type)
    const { value: loadW, source } = effectiveDefaultLoad(type, plan.catalog_defaults)
    return {
      type,
      label,
      loadW,
      catalogLoadW,
      overridden: source === 'plan',
      others: devicesAtOtherLoads(plan, type),
    }
  })
})

const overriddenCount = computed(() => rows.value.filter((row) => row.overridden).length)

function setDefault(deviceType: DeviceType, loadW: number | null): void {
  editorStore.mutate({ type: 'setDeviceDefaultLoad', deviceType, loadW })
}

function applyDefault(deviceType: DeviceType, fromLoadW: number): void {
  editorStore.mutate({ type: 'applyDeviceDefaultLoad', deviceType, fromLoadW })
}

function handleToggle(event: Event): void {
  if (!(event.target instanceof HTMLDetailsElement)) return
  preferences.setExpanded('device-defaults', event.target.open)
}
</script>

<template>
  <section aria-label="Default device loads" class="text-xs">
    <details :open="preferences.isExpanded('device-defaults')" @toggle="handleToggle">
      <summary class="text-ink cursor-pointer font-semibold">
        Default device loads
        <span v-if="overriddenCount > 0" class="text-ink-muted font-normal">
          ({{ overriddenCount }} changed)
        </span>
      </summary>
      <p class="text-ink-muted mt-1 leading-relaxed">
        For devices placed from now on in this plan. Those already placed keep their load until you
        apply the default to them, which also replaces a load set by hand.
      </p>
      <ul class="mt-2 flex flex-col gap-2">
        <DeviceDefaultLoadRow
          v-for="row in rows"
          :key="row.type"
          :label="row.label"
          :load-w="row.loadW"
          :catalog-load-w="row.catalogLoadW"
          :overridden="row.overridden"
          :others="row.others"
          @set-default="setDefault(row.type, $event)"
          @apply-default="applyDefault(row.type, $event)"
        />
      </ul>
    </details>
  </section>
</template>
