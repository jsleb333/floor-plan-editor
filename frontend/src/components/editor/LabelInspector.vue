<script setup lang="ts">
import { Trash2 } from 'lucide-vue-next'
import { computed, onMounted, ref, watch } from 'vue'

import { MAX_LABEL_SIZE_IN, MIN_LABEL_SIZE_IN, parseLabelSize } from '@/engine/labelSize'
import type { Label } from '@/types/plan'
import { formatInches, parseFeetInches } from '@/utils/units'

/** Font size presets in inches of plan space (spec S7). */
const SIZE_PRESETS_IN = [6, 8, 12]
/** Quick rotation presets in degrees: horizontal and vertical (spec S7). */
const ROTATION_PRESETS_DEG = [0, 90]
const SIZE_TOLERANCE_IN = 1e-9
const SIZE_DECIMALS = 3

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

const isCustomSize = computed(() => !SIZE_PRESETS_IN.some(isCurrentSize))
/** What the custom field reads at rest: the size itself, unless a preset already shows it. */
const restingSizeText = computed(() => (isCustomSize.value ? sizeText(props.label.size_in) : ''))
const sizeDraft = ref(restingSizeText.value)
const sizeError = ref(false)
const sizeFieldClasses = computed(() => {
  if (sizeError.value) return 'border-danger'
  return isCustomSize.value ? 'border-accent bg-accent-soft text-accent' : 'border-line'
})

function isCurrentSize(sizeIn: number): boolean {
  return Math.abs(sizeIn - props.label.size_in) < SIZE_TOLERANCE_IN
}

/** The size as a fraction of an inch when that is exact, as a decimal otherwise. */
function sizeText(sizeIn: number): string {
  const fraction = formatInches(sizeIn)
  return parseFeetInches(fraction) === sizeIn
    ? fraction
    : `${Number(sizeIn.toFixed(SIZE_DECIMALS))}"`
}

function resetSizeDraft(): void {
  sizeDraft.value = restingSizeText.value
  sizeError.value = false
}

function setSize(sizeIn: number): void {
  resetSizeDraft()
  if (!isCurrentSize(sizeIn)) update({ size_in: sizeIn })
}

function applyCustomSize(): void {
  const text = sizeDraft.value.trim()
  if (text === '' || text === restingSizeText.value) {
    resetSizeDraft()
    return
  }
  const sizeIn = parseLabelSize(text)
  if (sizeIn === null) {
    sizeError.value = true
    return
  }
  setSize(sizeIn)
}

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

watch([() => props.label.id, () => props.label.size_in], resetSizeDraft)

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
          :aria-pressed="isCurrentSize(preset)"
          class="rounded-md border px-2 py-1 transition-colors"
          :class="
            isCurrentSize(preset)
              ? 'border-accent bg-accent-soft text-accent'
              : 'border-line text-ink-muted hover:text-ink'
          "
          @click="setSize(preset)"
        >
          {{ preset }}"
        </button>
      </div>
      <label class="mt-2 block">
        <span class="text-ink-muted">Custom</span>
        <input
          v-model="sizeDraft"
          type="text"
          :placeholder="sizeText(label.size_in)"
          class="focus:border-accent mt-1 w-full rounded-md border px-2 py-1 outline-none"
          :class="sizeFieldClasses"
          :aria-invalid="sizeError"
          aria-label="Custom label size in inches"
          @keydown.enter.prevent="applyCustomSize"
          @blur="applyCustomSize"
        />
      </label>
      <p
        v-if="sizeError"
        role="alert"
        class="bg-danger-soft text-danger mt-1.5 rounded-md px-2 py-1.5 leading-snug"
      >
        Enter a size from {{ MIN_LABEL_SIZE_IN }}" to {{ MAX_LABEL_SIZE_IN }}", like 10 or 4 1/2.
      </p>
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
