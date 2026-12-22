import type { Device } from '@/types/plan'

/**
 * A copy of `device` under the caller's `id` (spec D3): every property is
 * kept, while wires and control links, which name devices by id, stay with the
 * original.
 */
export function copyDevice(device: Device, id: string): Device {
  return {
    ...device,
    id,
    attachment: device.attachment ? { ...device.attachment } : null,
    position: device.position ? { ...device.position } : null,
  }
}
