<script setup lang="ts">
import { onMounted, ref } from 'vue'

defineProps<{
  wireCount: number
}>()

const emit = defineEmits<{
  reconnect: []
  'delete-wires': []
  cancel: []
}>()

const reconnectButton = ref<HTMLButtonElement | null>(null)

onMounted(() => reconnectButton.value?.focus())
</script>

<template>
  <section
    role="alert"
    aria-label="Deleted devices have wires"
    class="border-line bg-surface shadow-panel absolute bottom-10 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-lg border px-3 py-2 text-xs"
  >
    <p class="text-ink">
      {{ wireCount === 1 ? '1 wire is' : `${wireCount} wires are` }} connected to what you are
      deleting.
    </p>
    <button
      ref="reconnectButton"
      type="button"
      class="bg-accent rounded-md px-2 py-1 font-semibold text-white"
      title="Wire the neighbouring devices to each other and remove the rest"
      @click="emit('reconnect')"
    >
      Reconnect wires
    </button>
    <button
      type="button"
      class="border-danger/40 text-danger hover:bg-danger-soft rounded-md border px-2 py-1"
      @click="emit('delete-wires')"
    >
      Delete wires
    </button>
    <button type="button" class="text-ink-muted hover:text-ink px-1 py-1" @click="emit('cancel')">
      Cancel (Esc)
    </button>
  </section>
</template>
