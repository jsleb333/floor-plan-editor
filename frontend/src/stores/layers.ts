import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { Ref } from 'vue'

import { layerOfElementKind, layerOfTool } from '@/utils/planLayers'
import type { PlanLayer } from '@/utils/planLayers'

/** One independently hideable axis of a circuit: its wires, or its devices (spec C6). */
export type CircuitAxis = 'wires' | 'devices'

/**
 * Session-level layer visibility (spec E7: the Inspector mode's overview).
 *
 * Structure covers walls, openings and stairs; devices cover electrical
 * pictograms; annotations cover labels and dimension lines; guides cover the
 * custom construction lines (spec S9) — hiding them also silences their snap
 * tier, since a guide nobody can see must not capture a cursor. Per-circuit
 * visibility (spec C6) has TWO independent axes — wires and devices — each
 * tracked as the SET OF HIDDEN circuit ids, so circuits default to fully
 * visible and newly created ones need no registration. The underlay's own
 * visibility/lock live in the document (`Underlay.visible`/`locked`); these UI
 * flags are not persisted — document-level layer states arrive with export in
 * M6.
 *
 * Each whole-plan layer can also be LOCKED (spec E7): a locked layer stays
 * visible and snappable but its elements cannot be selected or edited, and the
 * placement tools that write to it refuse. Locking "devices" covers wires too
 * (they are part of the electrical layer; their visibility stays per circuit).
 * A hidden layer's elements are just as unselectable, but hiding it does not
 * refuse its tools.
 */
export const useLayersStore = defineStore('layers', () => {
  const structureVisible = ref(true)
  const devicesVisible = ref(true)
  const annotationsVisible = ref(true)
  const guidesVisible = ref(true)
  const structureLocked = ref(false)
  const devicesLocked = ref(false)
  const annotationsLocked = ref(false)
  const guidesLocked = ref(false)
  const hiddenWireCircuitIds = ref<Set<string>>(new Set())
  const hiddenDeviceCircuitIds = ref<Set<string>>(new Set())

  const visibleFlags: Record<PlanLayer, Ref<boolean>> = {
    structure: structureVisible,
    devices: devicesVisible,
    annotations: annotationsVisible,
    guides: guidesVisible,
  }
  const lockedFlags: Record<PlanLayer, Ref<boolean>> = {
    structure: structureLocked,
    devices: devicesLocked,
    annotations: annotationsLocked,
    guides: guidesLocked,
  }

  /** Whether a layer is locked (spec E7). */
  function isLayerLocked(layer: PlanLayer): boolean {
    return lockedFlags[layer].value
  }

  /** Whether a layer's elements can be clicked, band-selected and edited: shown and unlocked. */
  function isLayerEditable(layer: PlanLayer): boolean {
    return visibleFlags[layer].value && !lockedFlags[layer].value
  }

  /** Whether elements of this kind are interactive; kinds outside the four layers always are. */
  function isElementKindEditable(kind: string): boolean {
    const layer = layerOfElementKind(kind)
    return layer === null || isLayerEditable(layer)
  }

  /** Whether a placement tool is refused because the layer it writes to is locked. */
  function isToolLocked(tool: string): boolean {
    const layer = layerOfTool(tool)
    return layer !== null && lockedFlags[layer].value
  }

  function hiddenIds(axis: CircuitAxis): Ref<Set<string>> {
    return axis === 'wires' ? hiddenWireCircuitIds : hiddenDeviceCircuitIds
  }

  /** Whether one axis of a circuit is shown on the canvas (spec C6). */
  function isCircuitAxisVisible(circuitId: string, axis: CircuitAxis): boolean {
    return !hiddenIds(axis).value.has(circuitId)
  }

  /** Shows or hides one axis of a circuit (spec C6). */
  function setCircuitAxisVisible(circuitId: string, axis: CircuitAxis, visible: boolean): void {
    const target = hiddenIds(axis)
    const next = new Set(target.value)
    if (visible) next.delete(circuitId)
    else next.add(circuitId)
    target.value = next
  }

  /** Toggles one axis of a circuit (spec C6). */
  function toggleCircuitAxis(circuitId: string, axis: CircuitAxis): void {
    setCircuitAxisVisible(circuitId, axis, !isCircuitAxisVisible(circuitId, axis))
  }

  return {
    structureVisible,
    devicesVisible,
    annotationsVisible,
    guidesVisible,
    structureLocked,
    devicesLocked,
    annotationsLocked,
    guidesLocked,
    hiddenWireCircuitIds,
    hiddenDeviceCircuitIds,
    isLayerLocked,
    isLayerEditable,
    isElementKindEditable,
    isToolLocked,
    isCircuitAxisVisible,
    setCircuitAxisVisible,
    toggleCircuitAxis,
  }
})
