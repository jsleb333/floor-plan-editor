import { computed } from 'vue'
import type { ComputedRef, Ref } from 'vue'

import { useEditorStore } from '@/stores/editor'
import { useLayersStore } from '@/stores/layers'
import type { Circuit, Device, PlanValidation } from '@/types/plan'
import { circuitsByDevice, isDeviceHiddenByCircuits } from '@/utils/circuitMembership'

const NO_DEVICE_IDS: ReadonlySet<string> = new Set()

export interface UseDeviceVisibilityReturn {
  /** Every device's circuits, in document order (spec C2/C6). */
  circuitMembership: ComputedRef<ReadonlyMap<string, readonly Circuit[]>>
  /** Devices whose circuits all have their devices hidden (spec C6). */
  circuitHiddenDeviceIds: ComputedRef<ReadonlySet<string>>
  /** The devices the canvas shows, in render order: only these can be picked (spec C6/E7). */
  drawnDevices: ComputedRef<readonly Device[]>
}

/**
 * Which devices of the open plan the canvas shows, given the visibility of
 * their layer (spec E7) and of their circuits (spec C6).
 *
 * @param validation The live validation, passed in so that a caller already
 *     holding one does not run a second pass.
 */
export function useDeviceVisibility(
  validation: Readonly<Ref<PlanValidation>>,
): UseDeviceVisibilityReturn {
  const editorStore = useEditorStore()
  const layersStore = useLayersStore()

  const circuitMembership = computed<ReadonlyMap<string, readonly Circuit[]>>(() =>
    circuitsByDevice(validation.value, editorStore.document?.circuits ?? []),
  )

  const circuitHiddenDeviceIds = computed<ReadonlySet<string>>(() => {
    if (layersStore.hiddenDeviceCircuitIds.size === 0) return NO_DEVICE_IDS
    const hidden = (editorStore.document?.devices ?? []).filter((device) =>
      isDeviceHiddenByCircuits(device, circuitMembership.value, (circuitId) =>
        layersStore.isCircuitAxisVisible(circuitId, 'devices'),
      ),
    )
    return new Set(hidden.map((device) => device.id))
  })

  const drawnDevices = computed<readonly Device[]>(() => {
    if (!layersStore.devicesVisible) return []
    const devices = editorStore.document?.devices ?? []
    const hidden = circuitHiddenDeviceIds.value
    return hidden.size === 0 ? devices : devices.filter((device) => !hidden.has(device.id))
  })

  return { circuitMembership, circuitHiddenDeviceIds, drawnDevices }
}
