<script setup lang="ts">
import {
  Circle,
  CircleDot,
  Focus,
  Lightbulb,
  LightbulbOff,
  Plus,
  Trash2,
  TriangleAlert,
  Zap,
  ZapOff,
} from 'lucide-vue-next'
import { computed, ref } from 'vue'
import type { Component } from 'vue'

import { useCircuitValidation } from '@/composables/useCircuitValidation'
import { catalogEntry } from '@/devices/catalog'
import { useEditorStore } from '@/stores/editor'
import { useLayersStore } from '@/stores/layers'
import type { CircuitAxis } from '@/stores/layers'
import type { Circuit, CircuitLoad } from '@/types/plan'
import { NEW_CIRCUIT_BREAKER_A, NEW_CIRCUIT_VOLTAGE_V } from '@/utils/circuits'

/** Breaker ratings offered when creating or editing a circuit (spec C1). */
const BREAKER_RATINGS: readonly number[] = [15, 20, 30, 40]

/**
 * The two independent visibility toggles every circuit row carries (spec C6) —
 * two explicit buttons rather than one cycling tri-state. Each carries the noun
 * that names it in its aria-label plus an icon pair that says both WHICH axis it
 * is and whether that axis is currently shown.
 */
const VISIBILITY_AXES: readonly {
  id: CircuitAxis
  noun: string
  shownIcon: Component
  hiddenIcon: Component
}[] = [
  { id: 'wires', noun: 'wires', shownIcon: Zap, hiddenIcon: ZapOff },
  { id: 'devices', noun: 'devices', shownIcon: Lightbulb, hiddenIcon: LightbulbOff },
]

const editorStore = useEditorStore()
const layersStore = useLayersStore()
const { validation, loadByCircuit } = useCircuitValidation()

const circuits = computed<readonly Circuit[]>(() => {
  void editorStore.documentVersion
  return editorStore.document?.circuits ?? []
})

const unassignedDevices = computed(() => {
  void editorStore.documentVersion
  const devices = editorStore.document?.devices ?? []
  const ids = new Set(validation.value.unassigned_device_ids)
  return devices.filter((device) => ids.has(device.id))
})

/** The last refused colour pick, shown under its circuit's row (spec C2). */
const colorError = ref<{ circuitId: string; message: string } | null>(null)

/** How many of each circuit's devices are also wired into another circuit (spec C3). */
const sharedDeviceCounts = computed<Map<string, number>>(() => {
  const counts = new Map<string, number>()
  for (const circuitIds of Object.values(validation.value.multi_circuit_device_ids)) {
    for (const id of circuitIds) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
})

function loadFor(circuitId: string): CircuitLoad | undefined {
  return loadByCircuit.value.get(circuitId)
}

/** Bar fill fraction (0..1) from the circuit's amps against its breaker. */
function fillFraction(load: CircuitLoad | undefined): number {
  if (!load || load.amps === null || load.breaker_a <= 0) return 0
  return Math.min(1, load.amps / load.breaker_a)
}

function barClass(load: CircuitLoad | undefined): string {
  if (!load) return 'bg-ink-faint'
  if (load.status === 'over') return 'bg-danger'
  if (load.status === 'warning') return 'bg-amber-500'
  return 'bg-emerald-500'
}

function loadLabel(load: CircuitLoad | undefined, circuit: Circuit): string {
  if (!load || load.amps === null) return 'no load'
  return `${Math.round(load.load_w)} W · ${load.amps.toFixed(1)} / ${circuit.breaker_a} A`
}

function update(circuit: Circuit, patch: Partial<Circuit>): void {
  editorStore.mutate({
    type: 'updateCircuit',
    circuitId: circuit.id,
    circuit: { ...circuit, ...patch },
  })
}

function onNameInput(circuit: Circuit, event: Event): void {
  if (event.target instanceof HTMLInputElement) update(circuit, { name: event.target.value })
}

/** Applies a picked colour unless another circuit already owns it exactly (spec C2). */
function onColorInput(circuit: Circuit, event: Event): void {
  if (!(event.target instanceof HTMLInputElement)) return
  const color = event.target.value.toLowerCase()
  const owner = circuits.value.find(
    (other) => other.id !== circuit.id && other.color.toLowerCase() === color,
  )
  if (owner) {
    event.target.value = circuit.color
    colorError.value = { circuitId: circuit.id, message: `${owner.name} already uses this colour` }
    return
  }
  colorError.value = null
  update(circuit, { color })
}

function onBreakerChange(circuit: Circuit, event: Event): void {
  if (event.target instanceof HTMLSelectElement) {
    update(circuit, { breaker_a: Number.parseInt(event.target.value, 10) })
  }
}

function onKindChange(circuit: Circuit, event: Event): void {
  if (event.target instanceof HTMLSelectElement) {
    update(circuit, { kind: event.target.value as Circuit['kind'] })
  }
}

function createCircuit(): void {
  const id = crypto.randomUUID()
  const count = circuits.value.length
  editorStore.mutate({
    type: 'addCircuit',
    circuit: {
      id,
      name: `Circuit ${count + 1}`,
      color: editorStore.nextCircuitColor(),
      breaker_a: NEW_CIRCUIT_BREAKER_A,
      voltage_v: NEW_CIRCUIT_VOLTAGE_V,
      kind: 'power',
    },
  })
  editorStore.setActiveCircuit(id)
}

function removeCircuit(circuit: Circuit): void {
  editorStore.mutate({ type: 'removeCircuit', circuitId: circuit.id })
}

/**
 * A row click sets the DRAWING TARGET only (spec W1/C5): new wires land on the
 * active circuit. Isolation — the viewing filter — is the row's own explicit
 * button; conflating the two is a known UX trap. The visibility toggles and
 * delete stop their click, so hiding or removing a circuit never retargets.
 */
function selectRow(circuit: Circuit): void {
  editorStore.setActiveCircuit(circuit.id)
}

/** Accessible name for the isolate toggle, e.g. "Isolate Kitchen". */
function isolateLabel(circuit: Circuit): string {
  return editorStore.isolatedCircuitId === circuit.id
    ? `Exit ${circuit.name} isolation`
    : `Isolate ${circuit.name}`
}

/**
 * Flips one visibility axis of a circuit (spec C6). Shift-click flips BOTH axes
 * to the clicked one's new state — the power-user shortcut for muting or
 * restoring a whole circuit at once, spelled out in the panel's help text.
 */
function toggleVisibility(circuit: Circuit, axis: CircuitAxis, event: MouseEvent): void {
  const visible = !layersStore.isCircuitAxisVisible(circuit.id, axis)
  if (!event.shiftKey) {
    layersStore.setCircuitAxisVisible(circuit.id, axis, visible)
    return
  }
  for (const other of VISIBILITY_AXES) {
    layersStore.setCircuitAxisVisible(circuit.id, other.id, visible)
  }
}

/** Accessible name for a visibility toggle, e.g. "Hide Kitchen wires". */
function visibilityLabel(circuit: Circuit, axis: (typeof VISIBILITY_AXES)[number]): string {
  const action = layersStore.isCircuitAxisVisible(circuit.id, axis.id) ? 'Hide' : 'Show'
  return `${action} ${circuit.name} ${axis.noun}`
}

function selectDevice(deviceId: string): void {
  editorStore.select([{ kind: 'device', id: deviceId }])
}

function deviceLabel(type: string): string {
  return catalogEntry(type as Parameters<typeof catalogEntry>[0]).label
}
</script>

<template>
  <section aria-label="Circuits" class="flex flex-col gap-3 text-xs">
    <header class="flex items-center justify-between">
      <h3 class="text-ink text-sm font-semibold">Circuits</h3>
      <button
        type="button"
        class="border-line text-ink-muted hover:text-ink hover:border-accent flex items-center gap-1 rounded-md border px-2 py-1 transition-colors"
        @click="createCircuit"
      >
        <Plus :size="13" aria-hidden="true" />
        New circuit
      </button>
    </header>

    <p v-if="circuits.length === 0" class="text-ink-muted leading-relaxed">
      No circuits yet. Create one, then draw wires with the Wire tool (<kbd>E</kbd> <kbd>W</kbd>) to
      connect a source — the panel, or a feed from another floor — to your devices.
    </p>

    <p
      v-if="circuits.length > 0 && !validation.has_source"
      role="status"
      class="flex items-start gap-1 leading-relaxed text-amber-600"
    >
      <TriangleAlert :size="12" class="mt-0.5 shrink-0" aria-hidden="true" />
      No source yet. Place an electrical panel or a feed from another floor, then wire your circuits
      from it.
    </p>

    <ul class="flex flex-col gap-2">
      <li
        v-for="circuit in circuits"
        :key="circuit.id"
        class="cursor-pointer rounded-md border p-2 transition-colors"
        :class="
          editorStore.activeCircuitId === circuit.id
            ? 'border-accent bg-accent-soft'
            : 'border-line hover:border-accent/50'
        "
        @click="selectRow(circuit)"
      >
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="shrink-0 rounded transition-colors"
            :class="editorStore.activeCircuitId === circuit.id ? 'text-accent' : 'text-ink-faint'"
            :aria-pressed="editorStore.activeCircuitId === circuit.id"
            :aria-label="`Make ${circuit.name} the active circuit`"
            @click.stop="selectRow(circuit)"
          >
            <component
              :is="editorStore.activeCircuitId === circuit.id ? CircleDot : Circle"
              :size="13"
              aria-hidden="true"
            />
          </button>
          <label
            class="relative h-5 w-5 shrink-0 cursor-pointer rounded"
            :style="{ backgroundColor: circuit.color }"
            :aria-label="`${circuit.name} colour`"
          >
            <input
              type="color"
              :value="circuit.color"
              class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              @input="onColorInput(circuit, $event)"
            />
          </label>
          <input
            :value="circuit.name"
            class="text-ink min-w-0 flex-1 truncate rounded border border-transparent bg-transparent px-1 py-0.5 font-medium focus:border-accent focus:bg-surface"
            :aria-label="`${circuit.name} name`"
            @focus="selectRow(circuit)"
            @input="onNameInput(circuit, $event)"
          />
          <span
            v-if="editorStore.isolatedCircuitId === circuit.id"
            class="text-accent shrink-0 text-[10px] font-semibold uppercase"
          >
            Isolated
          </span>
          <button
            type="button"
            class="hover:bg-canvas rounded p-1 transition-colors"
            :class="editorStore.isolatedCircuitId === circuit.id ? 'text-accent' : 'text-ink-faint'"
            :aria-pressed="editorStore.isolatedCircuitId === circuit.id"
            :aria-label="isolateLabel(circuit)"
            @click="editorStore.toggleIsolatedCircuit(circuit.id)"
          >
            <Focus :size="13" aria-hidden="true" />
          </button>
          <button
            v-for="axis in VISIBILITY_AXES"
            :key="axis.id"
            type="button"
            class="hover:bg-canvas rounded p-1 transition-colors"
            :class="
              layersStore.isCircuitAxisVisible(circuit.id, axis.id) ? 'text-ink' : 'text-ink-faint'
            "
            :aria-pressed="layersStore.isCircuitAxisVisible(circuit.id, axis.id)"
            :aria-label="visibilityLabel(circuit, axis)"
            @click.stop="toggleVisibility(circuit, axis.id, $event)"
          >
            <component
              :is="
                layersStore.isCircuitAxisVisible(circuit.id, axis.id)
                  ? axis.shownIcon
                  : axis.hiddenIcon
              "
              :size="13"
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            class="text-ink-faint hover:text-danger rounded p-1 transition-colors"
            :aria-label="`Delete ${circuit.name}`"
            @click.stop="removeCircuit(circuit)"
          >
            <Trash2 :size="13" aria-hidden="true" />
          </button>
        </div>

        <div class="mt-2 flex items-center gap-1.5">
          <select
            :value="circuit.breaker_a"
            class="border-line focus:border-accent rounded border px-1 py-0.5 tabular-nums outline-none"
            aria-label="Breaker rating"
            @change="onBreakerChange(circuit, $event)"
          >
            <option v-for="rating in BREAKER_RATINGS" :key="rating" :value="rating">
              {{ rating }} A
            </option>
          </select>
          <div class="flex overflow-hidden rounded border" role="group" aria-label="Voltage">
            <button
              v-for="volts in [120, 240]"
              :key="volts"
              type="button"
              class="px-1.5 py-0.5 tabular-nums transition-colors"
              :class="
                circuit.voltage_v === volts
                  ? 'bg-accent text-white'
                  : 'text-ink-muted hover:text-ink'
              "
              @click="update(circuit, { voltage_v: volts as 120 | 240 })"
            >
              {{ volts }}
            </button>
          </div>
          <select
            :value="circuit.kind"
            class="border-line focus:border-accent ml-auto rounded border px-1 py-0.5 outline-none"
            aria-label="Circuit kind"
            @change="onKindChange(circuit, $event)"
          >
            <option value="power">power</option>
            <option value="data">data</option>
            <option value="low_voltage">low-V</option>
          </select>
        </div>

        <div class="mt-2 flex items-center gap-2">
          <div class="bg-line h-1.5 flex-1 overflow-hidden rounded-full">
            <div
              class="h-full rounded-full transition-all"
              :class="barClass(loadFor(circuit.id))"
              :style="{ width: `${fillFraction(loadFor(circuit.id)) * 100}%` }"
            />
          </div>
          <span class="text-ink-muted shrink-0 tabular-nums">
            {{ loadLabel(loadFor(circuit.id), circuit) }}
          </span>
        </div>

        <p
          v-if="(loadFor(circuit.id)?.floating_device_ids.length ?? 0) > 0"
          class="text-amber-600 mt-1 flex items-center gap-1"
        >
          <TriangleAlert :size="12" aria-hidden="true" />
          {{ loadFor(circuit.id)?.floating_device_ids.length }} floating (not reaching a source)
        </p>
        <p
          v-if="(sharedDeviceCounts.get(circuit.id) ?? 0) > 0"
          class="text-amber-600 mt-1 flex items-center gap-1"
        >
          <TriangleAlert :size="12" aria-hidden="true" />
          {{ sharedDeviceCounts.get(circuit.id) }} also on another circuit
        </p>
        <p
          v-if="colorError?.circuitId === circuit.id"
          role="alert"
          class="text-danger mt-1 flex items-center gap-1"
        >
          <TriangleAlert :size="12" aria-hidden="true" />
          {{ colorError.message }}
        </p>
      </li>
    </ul>

    <p v-if="circuits.length > 0" class="text-ink-muted leading-relaxed">
      Clicking a row makes that circuit active — new wires land on it. Isolating filters the canvas
      to one circuit and dims the rest; it is a separate button, so the drawing target and the view
      never move together. Each circuit also hides its wires and its devices independently —
      shift-click either toggle to hide or show both at once. Sources and devices on no circuit
      always stay visible.
    </p>

    <section
      v-if="unassignedDevices.length > 0"
      aria-label="Unassigned devices"
      class="border-line mt-1 border-t pt-3"
    >
      <h4 class="text-ink flex items-center gap-1 font-semibold">
        <TriangleAlert :size="12" class="text-amber-600" aria-hidden="true" />
        Unassigned ({{ unassignedDevices.length }})
      </h4>
      <p class="text-ink-faint mt-0.5">Powered devices not wired to any circuit.</p>
      <ul class="mt-1.5 flex flex-col gap-1">
        <li v-for="device in unassignedDevices" :key="device.id">
          <button
            type="button"
            class="text-ink-muted hover:text-ink hover:bg-canvas w-full truncate rounded px-1.5 py-1 text-left transition-colors"
            @click="selectDevice(device.id)"
          >
            {{ device.label || deviceLabel(device.type) }}
          </button>
        </li>
      </ul>
    </section>
  </section>
</template>
