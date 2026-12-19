<script setup lang="ts">
import { Trash2 } from 'lucide-vue-next'
import { onMounted, ref, watch } from 'vue'

import type { Label } from '@/types/plan'

/** Font size presets in inches of plan space (spec S7). */
const SIZE_PRESETS_IN = [6, 8, 12]
/** Quick rotation presets in degrees: horizontal and vertical (spec S7). */
const ROTATION_PRESETS_DEG = [0, 90]

const props = defineProps<{
  label: Label
  /** Focus and select the text input on mount (right after placement, spec S7). */
  autofocus?: boolean
}>()

const emit = defineEmits<{
  /** Whole-label replacement — the page dispatches ONE updateLabel (one undo step). */
  'update-label': [label: Label]
  'delete-label': []
}>()

const textInput = ref<HTMLInputElement | null>(null)
const textDraft = ref(props.label.text)
const rotationDraft = ref('')
const rotationError = ref(false)

function update(patch: Partial<Label>): void {
  emit('update-label', { ...props.label, ...patch })
}

function applyText(): void {
  if (textDraft.value === props.label.text) return
  update({ text: textDraft.value })
}

function applyRotation(): void {
  if (rotationDraft.value.trim() === '') {
    rotationError.value = false
    return
  }
  const parsed = Number.parseFloat(rotationDraft.value)
  if (!Number.isFinite(parsed)) {
    rotationError.value = true
    return
  }
  rotationError.value = false
  rotationDraft.value = ''
  if (parsed !== props.label.rotation_deg) update({ rotation_deg: parsed })
}

watch(
  () => props.label.id,
  () => {
    textDraft.value = props.label.text
    rotationDraft.value = ''
    rotationError.value = false
    if (props.autofocus) {
      textInput.value?.focus()
      textInput.value?.select()
    }
  },
)

watch(
  () => props.label.text,
  (text) => {
    if (textInput.value !== document.activeElement) textDraft.value = text
  },
)

onMounted(() => {
  if (props.autofocus) {
    textInput.value?.focus()
    textInput.value?.select()
  }
})
</script>

<template>
  <section aria-label="Label inspector" class="flex flex-col gap-4 text-xs">
    <header>
      <h3 class="text-ink text-sm font-semibold">Label</h3>
    </header>

    <label class="block">
      <span class="text-ink font-semibold">Text</span>
      <input
        ref="textInput"
        v-model="textDraft"
        type="text"
        class="border-line focus:border-accent mt-1 w-full rounded-md border px-2 py-1 outline-none"
        aria-label="Label text"
        @input="applyText"
        @keydown.enter.prevent="applyText"
        @blur="applyText"
      />
    </label>

    <div>
      <h4 class="text-ink mb-1 font-semibold">Size</h4>
      <div class="flex gap-1.5" role="group" aria-label="Label size presets">
        <button
          v-for="preset in SIZE_PRESETS_IN"
          :key="preset"
          type="button"
          :aria-pressed="preset === label.size_in"
          class="rounded-md border px-2 py-1 transition-colors"
          :class="
            preset === label.size_in
              ? 'border-accent bg-accent-soft text-accent'
              : 'border-line text-ink-muted hover:text-ink'
          "
          @click="update({ size_in: preset })"
        >
          {{ preset }}"
        </button>
      </div>
    </div>

    <div>
      <h4 class="text-ink mb-1 font-semibold">Rotation</h4>
      <p
        v-if="rotationError"
        role="alert"
        class="bg-danger-soft text-danger mb-1.5 rounded-md px-2 py-1.5 leading-snug"
      >
        Enter the rotation in degrees, like 90 or -30.
      </p>
      <div class="flex items-center gap-1.5">
        <input
          v-model="rotationDraft"
          type="text"
          inputmode="decimal"
          :placeholder="`${label.rotation_deg}°`"
          class="border-line focus:border-accent min-w-0 flex-1 rounded-md border px-2 py-1 outline-none"
          aria-label="Label rotation in degrees"
          @keydown.enter.prevent="applyRotation"
          @blur="applyRotation"
        />
        <div class="flex gap-1.5" role="group" aria-label="Label rotation presets">
          <button
            v-for="preset in ROTATION_PRESETS_DEG"
            :key="preset"
            type="button"
            :aria-pressed="preset === label.rotation_deg"
            class="rounded-md border px-2 py-1 transition-colors"
            :class="
              preset === label.rotation_deg
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-line text-ink-muted hover:text-ink'
            "
            @click="update({ rotation_deg: preset })"
          >
            {{ preset }}°
          </button>
        </div>
      </div>
    </div>

    <button
      type="button"
      class="border-danger/40 text-danger hover:bg-danger-soft flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 transition-colors"
      @click="emit('delete-label')"
    >
      <Trash2 :size="13" aria-hidden="true" />
      Delete label
    </button>
  </section>
</template>
