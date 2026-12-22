import type { PlanDocument, Wire } from '@/types/plan'

/**
 * Every device a deletion takes away: the named ones, and those attached to a
 * wall that goes (spec §4.2: nothing floats).
 */
export function devicesRemovedWith(
  document: PlanDocument,
  wallIds: ReadonlySet<string>,
  deviceIds: ReadonlySet<string>,
): Set<string> {
  return new Set(
    document.devices
      .filter(
        (device) =>
          deviceIds.has(device.id) ||
          (device.attachment !== null && wallIds.has(device.attachment.wall_id)),
      )
      .map((device) => device.id),
  )
}

/** The wires with at least one end on one of `deviceIds`. */
export function wiresTouching(document: PlanDocument, deviceIds: ReadonlySet<string>): Wire[] {
  return document.wires.filter(
    (wire) => deviceIds.has(wire.from_device_id) || deviceIds.has(wire.to_device_id),
  )
}
