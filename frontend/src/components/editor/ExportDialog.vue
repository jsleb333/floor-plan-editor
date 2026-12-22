<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import type { Circuit, PlanDocument } from '@/types/plan'
import { downloadBlob } from '@/export/download'
import {
  EXPORT_LANGUAGES,
  EXPORT_LANGUAGE_LABELS,
  preferredExportLanguage,
} from '@/export/exportLocale'
import type { ExportLanguage } from '@/export/exportLocale'
import { exportPlanJson } from '@/export/jsonExport'
import {
  MAX_PIXELS_PER_FOOT,
  MAX_TOTAL_PIXELS,
  MIN_PIXELS_PER_FOOT,
  PIXELS_PER_FOOT_PRESETS,
  largestPixelsPerFoot,
  measurePng,
  parsePixelsPerFoot,
  renderPlanPng,
} from '@/export/pngExport'
import { buildPlanSvg, planViewBox, slugify } from '@/export/svgExport'
import type { SvgExportOptions, UnderlayEmbed } from '@/export/svgExport'
import { embedUnderlay } from '@/export/underlayEmbed'
import { usePreferencesStore } from '@/stores/preferences'

type ExportFormat = 'svg' | 'png' | 'json'

const props = defineProps<{
  planName: string
  document: PlanDocument
  circuits: readonly Circuit[]
  /** Natural pixel size of the underlay image, or null when there is none/unloaded. */
  underlayImageSize: { width: number; height: number } | null
  /** Circuit ids visible on the canvas — the default export selection (spec X4). */
  visibleCircuitIds: readonly string[]
}>()

const emit = defineEmits<{
  close: []
}>()

const EXTENSIONS: Record<ExportFormat, string> = { svg: '.svg', png: '.png', json: '.json' }
const FORMATS: readonly ExportFormat[] = ['svg', 'png', 'json']
const PIXELS_PER_MEGAPIXEL = 1_000_000

const preferences = usePreferencesStore()

const format = ref<ExportFormat>('svg')
const includeStructure = ref(true)
const includeDevices = ref(true)
const includeUnderlay = ref(false)
const includeLabels = ref(true)
const includeDimensions = ref(true)
const includeGuides = ref(false)
const includeLegend = ref(true)
const legendLanguage = ref<ExportLanguage>(preferredExportLanguage(navigator.languages ?? []))
const presetPixelsPerFoot = ref(24)
/** A typed scale, which wins over the preset until it is cleared (spec X3). */
const customScaleText = ref('')
const transparentBackground = ref(false)
const selectedCircuitIds = ref<Set<string>>(new Set(props.visibleCircuitIds))
const filenameBase = ref(slugify(props.planName))
const busy = ref(false)
const error = ref<string | null>(null)

const hasUnderlay = computed(
  () => props.document.underlay !== null && props.underlayImageSize !== null,
)
/** Guides are offered only when the plan has some (spec S9/X4: off by default). */
const hasGuides = computed(() => props.document.guides.length > 0)
const showRasterOptions = computed(() => format.value === 'png')
const showLayerOptions = computed(() => format.value === 'svg' || format.value === 'png')
const filename = computed(
  () => `${filenameBase.value || slugify(props.planName)}${EXTENSIONS[format.value]}`,
)

/** The chosen scale, or null while the typed one is not valid. */
const pixelsPerFoot = computed(() =>
  customScaleText.value.trim() === ''
    ? presetPixelsPerFoot.value
    : parsePixelsPerFoot(customScaleText.value),
)
const isCustomScale = computed(
  () => pixelsPerFoot.value !== null && !PIXELS_PER_FOOT_PRESETS.includes(pixelsPerFoot.value),
)

/** The sheet the PNG would cover. The underlay only needs its size here, so its image is not read. */
const pngViewBox = computed(() => {
  const size = props.underlayImageSize
  const underlay =
    includeUnderlay.value && hasUnderlay.value && size
      ? { dataUri: '', pixelWidth: size.width, pixelHeight: size.height }
      : null
  return planViewBox(props.document, sharedSvgOptions(underlay))
})
const pngMeasure = computed(() =>
  pixelsPerFoot.value === null
    ? null
    : measurePng(pngViewBox.value.width, pngViewBox.value.height, pixelsPerFoot.value),
)

/** Why the PNG cannot be exported at the chosen scale, or null (spec X3). */
const scaleProblem = computed<string | null>(() => {
  if (!showRasterOptions.value) return null
  if (pngMeasure.value === null) {
    return `Enter a scale from ${MIN_PIXELS_PER_FOOT} to ${MAX_PIXELS_PER_FOOT} pixels per foot.`
  }
  if (pngMeasure.value.fits) return null
  const cap = `This image is over the ${MAX_TOTAL_PIXELS / PIXELS_PER_MEGAPIXEL} megapixel limit.`
  const largest = largestPixelsPerFoot(pngViewBox.value.width, pngViewBox.value.height)
  return largest === null
    ? `${cap} The plan is too large for a PNG at any scale.`
    : `${cap} The largest scale that fits is ${largest} pixels per foot.`
})

const customScaleClasses = computed(() => {
  if (pixelsPerFoot.value === null) return 'border-danger'
  return isCustomScale.value ? 'border-accent bg-accent-soft text-accent' : 'border-line'
})

function choosePresetScale(preset: number): void {
  presetPixelsPerFoot.value = preset
  customScaleText.value = ''
}

function toggleCircuit(id: string): void {
  const next = new Set(selectedCircuitIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selectedCircuitIds.value = next
}

function circuitIdsOption(): 'all' | string[] {
  if (selectedCircuitIds.value.size === props.circuits.length) return 'all'
  return [...selectedCircuitIds.value]
}

async function resolveUnderlay(): Promise<UnderlayEmbed | null> {
  if (!includeUnderlay.value || !props.document.underlay || !props.underlayImageSize) return null
  return embedUnderlay(props.document.underlay, props.underlayImageSize)
}

function sharedSvgOptions(underlay: UnderlayEmbed | null): SvgExportOptions {
  return {
    includeStructure: includeStructure.value,
    includeDevices: includeDevices.value,
    includeUnderlay: includeUnderlay.value && hasUnderlay.value,
    includeLabels: includeLabels.value,
    includeDimensions: includeDimensions.value,
    includeGuides: includeGuides.value && hasGuides.value,
    circuitIds: circuitIdsOption(),
    underlay,
    includeLegend: includeLegend.value,
    legendLanguage: legendLanguage.value,
    defaultPrecisionIn: preferences.displayPrecisionIn,
  }
}

async function handleExport(): Promise<void> {
  if (busy.value || scaleProblem.value !== null) return
  busy.value = true
  error.value = null
  try {
    if (format.value === 'json') {
      const blob = exportPlanJson(
        { name: props.planName, document: props.document },
        new Date().toISOString(),
      )
      downloadBlob(blob, filename.value)
    } else if (format.value === 'svg') {
      const underlay = await resolveUnderlay()
      const svg = buildPlanSvg(props.document, sharedSvgOptions(underlay))
      downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), filename.value)
    } else if (pixelsPerFoot.value !== null) {
      const scale = pixelsPerFoot.value
      const underlay = await resolveUnderlay()
      const blob = await renderPlanPng(props.document, {
        ...sharedSvgOptions(underlay),
        pixelsPerFoot: scale,
        transparentBackground: transparentBackground.value,
      })
      downloadBlob(blob, filename.value)
    }
    emit('close')
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Export failed'
  } finally {
    busy.value = false
  }
}

watch(
  () => props.planName,
  (name) => {
    filenameBase.value = slugify(name)
  },
)

watch(hasUnderlay, (has) => {
  if (!has) includeUnderlay.value = false
})

watch(hasGuides, (has) => {
  if (!has) includeGuides.value = false
})

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.stopPropagation()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeyDown, true))
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      @click.self="emit('close')"
      @keydown.esc="emit('close')"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-dialog-title"
        class="bg-surface rounded-card shadow-panel flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden"
      >
        <header class="border-line flex items-center justify-between border-b px-5 py-3">
          <h2 id="export-dialog-title" class="text-sm font-semibold">Export plan</h2>
          <button
            type="button"
            class="text-ink-muted hover:bg-canvas hover:text-ink rounded p-1 transition-colors"
            aria-label="Close export dialog"
            @click="emit('close')"
          >
            <X :size="16" aria-hidden="true" />
          </button>
        </header>

        <div class="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <fieldset>
            <legend class="text-ink-muted mb-1.5 text-xs font-medium">Format</legend>
            <div class="flex gap-2" role="radiogroup" aria-label="Export format">
              <button
                v-for="fmt in FORMATS"
                :key="fmt"
                type="button"
                role="radio"
                :aria-checked="format === fmt"
                class="flex-1 rounded-md border px-3 py-1.5 text-sm font-medium uppercase transition-colors"
                :class="
                  format === fmt
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-line text-ink-muted hover:text-ink'
                "
                @click="format = fmt"
              >
                {{ fmt }}
              </button>
            </div>
          </fieldset>

          <template v-if="showLayerOptions">
            <label class="flex items-center gap-2 text-sm">
              <input v-model="includeStructure" type="checkbox" class="accent-accent" />
              Include structure
            </label>
            <label class="flex items-center gap-2 text-sm">
              <input v-model="includeDevices" type="checkbox" class="accent-accent" />
              Include devices
            </label>
            <label class="flex items-center gap-2 text-sm">
              <input v-model="includeDimensions" type="checkbox" class="accent-accent" />
              Include dimensions
            </label>
            <label class="flex items-center gap-2 text-sm">
              <input v-model="includeLabels" type="checkbox" class="accent-accent" />
              Include room labels
            </label>

            <div>
              <label class="flex items-center gap-2 text-sm">
                <input v-model="includeLegend" type="checkbox" class="accent-accent" />
                Include legend
              </label>
              <div
                v-if="includeLegend"
                class="mt-1.5 ml-6 flex gap-2"
                role="radiogroup"
                aria-label="Legend language"
              >
                <button
                  v-for="language in EXPORT_LANGUAGES"
                  :key="language"
                  type="button"
                  role="radio"
                  :aria-checked="legendLanguage === language"
                  class="rounded-md border px-2.5 py-1 text-xs transition-colors"
                  :class="
                    legendLanguage === language
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line text-ink-muted hover:text-ink'
                  "
                  @click="legendLanguage = language"
                >
                  {{ EXPORT_LANGUAGE_LABELS[language] }}
                </button>
              </div>
            </div>

            <label
              class="flex items-center gap-2 text-sm"
              :class="{ 'text-ink-faint': !hasUnderlay }"
              :title="hasUnderlay ? undefined : 'This plan has no underlay image.'"
            >
              <input
                v-model="includeUnderlay"
                type="checkbox"
                class="accent-accent"
                :disabled="!hasUnderlay"
              />
              Include underlay image
            </label>

            <label
              class="flex items-center gap-2 text-sm"
              :class="{ 'text-ink-faint': !hasGuides }"
              :title="hasGuides ? undefined : 'This plan has no guides.'"
            >
              <input
                v-model="includeGuides"
                type="checkbox"
                class="accent-accent"
                :disabled="!hasGuides"
              />
              Include guides
            </label>

            <div v-if="circuits.length > 0" aria-label="Circuits to include">
              <p class="text-ink-muted mb-1.5 text-xs font-medium">Circuits</p>
              <ul class="space-y-1">
                <li v-for="circuit in circuits" :key="circuit.id">
                  <label class="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      class="accent-accent"
                      :checked="selectedCircuitIds.has(circuit.id)"
                      @change="toggleCircuit(circuit.id)"
                    />
                    <span
                      class="h-3 w-3 shrink-0 rounded"
                      :style="{ backgroundColor: circuit.color }"
                      aria-hidden="true"
                    />
                    {{ circuit.name }}
                  </label>
                </li>
              </ul>
            </div>
          </template>

          <template v-if="showRasterOptions">
            <div>
              <p class="text-ink-muted mb-1.5 text-xs font-medium">Scale (pixels per foot)</p>
              <div class="flex gap-2" role="radiogroup" aria-label="Raster scale">
                <button
                  v-for="preset in PIXELS_PER_FOOT_PRESETS"
                  :key="preset"
                  type="button"
                  role="radio"
                  :aria-checked="pixelsPerFoot === preset"
                  class="flex-1 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors"
                  :class="
                    pixelsPerFoot === preset
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line text-ink-muted hover:text-ink'
                  "
                  @click="choosePresetScale(preset)"
                >
                  {{ preset }}
                </button>
              </div>
              <label class="mt-2 flex items-center gap-2 text-sm">
                <span class="text-ink-muted">Custom</span>
                <input
                  v-model="customScaleText"
                  type="text"
                  inputmode="decimal"
                  :placeholder="`${presetPixelsPerFoot}`"
                  class="focus:border-accent min-w-0 flex-1 rounded-md border px-3 py-1.5 outline-none"
                  :class="customScaleClasses"
                  :aria-invalid="pixelsPerFoot === null"
                  aria-label="Custom scale in pixels per foot"
                />
              </label>
              <p v-if="pngMeasure" class="text-ink-muted mt-1.5 text-xs tabular-nums">
                Image size: {{ pngMeasure.width }} × {{ pngMeasure.height }} px
              </p>
              <p
                v-if="scaleProblem"
                role="alert"
                class="bg-danger-soft text-danger mt-1.5 rounded-md px-3 py-2 text-xs"
              >
                {{ scaleProblem }}
              </p>
            </div>
            <label class="flex items-center gap-2 text-sm">
              <input v-model="transparentBackground" type="checkbox" class="accent-accent" />
              Transparent background
            </label>
          </template>

          <div>
            <label for="export-filename" class="text-ink-muted mb-1.5 block text-xs font-medium">
              File name
            </label>
            <div class="border-line focus-within:border-accent flex items-center rounded-md border">
              <input
                id="export-filename"
                v-model="filenameBase"
                type="text"
                class="min-w-0 flex-1 rounded-l-md px-3 py-1.5 text-sm outline-none"
              />
              <span class="text-ink-faint px-2 text-sm tabular-nums">{{ EXTENSIONS[format] }}</span>
            </div>
          </div>

          <p
            v-if="error"
            role="alert"
            class="bg-danger-soft text-danger rounded-md px-3 py-2 text-xs"
          >
            {{ error }}
          </p>
        </div>

        <footer class="border-line flex justify-end gap-2 border-t px-5 py-3">
          <button
            type="button"
            class="text-ink-muted hover:text-ink rounded-md px-3 py-1.5 text-sm transition-colors"
            @click="emit('close')"
          >
            Cancel
          </button>
          <button
            type="button"
            :disabled="busy || scaleProblem !== null"
            class="bg-accent hover:bg-accent-strong rounded-md px-4 py-1.5 text-sm font-medium text-white transition-colors disabled:opacity-50"
            @click="handleExport"
          >
            {{ busy ? 'Exporting…' : 'Export' }}
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>
