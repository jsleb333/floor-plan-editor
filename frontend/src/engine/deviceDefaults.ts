import {
  catalogEntry,
  effectiveDefaultLoad,
  effectiveDeviceLoad,
  isPoweredType,
} from '@/devices/catalog'
import type { EditorCommand } from '@/engine/commands'
import type { DeviceType, PlanDocument } from '@/types/plan'

/** The primitive commands an edit of the default loads expands to, or why it is refused. */
export type DeviceDefaultPlan =
  { ok: true; commands: EditorCommand[] } | { ok: false; reason: string }

/** Placed devices of one type that share a load other than the type's default. */
export interface DevicesAtLoad {
  loadW: number
  count: number
}

/**
 * Plans a change of the plan's default load for a type (spec §5.9 tier 2),
 * which only affects future placements. A device without its own load follows
 * the default live, so each one first gets the load it draws now as its own:
 * no placed device, and no circuit total, changes. `null`, or the catalog's own
 * value, returns the type to the catalog default.
 */
export function planSetDeviceDefaultLoad(
  document: PlanDocument,
  { deviceType, loadW }: Extract<EditorCommand, { type: 'setDeviceDefaultLoad' }>,
): DeviceDefaultPlan {
  const entry = catalogEntry(deviceType)
  if (loadW !== null && !isPoweredType(deviceType)) {
    return { ok: false, reason: `${entry.label} draws no load, so it takes no default load.` }
  }
  if (loadW !== null && (!Number.isFinite(loadW) || loadW < 0)) {
    return { ok: false, reason: 'A default load must be 0 W or more.' }
  }
  const stored = loadW === entry.default_load_w ? null : loadW
  if (stored === (document.catalog_defaults[deviceType] ?? null)) return { ok: true, commands: [] }

  const currentW = effectiveDefaultLoad(deviceType, document.catalog_defaults).value
  const followers =
    currentW === (stored ?? entry.default_load_w)
      ? []
      : document.devices.filter((device) => device.type === deviceType && device.load_w === null)
  return {
    ok: true,
    commands: [
      ...followers.map((device): EditorCommand => ({
        type: 'updateDevice',
        deviceId: device.id,
        device: { ...device, load_w: currentW },
      })),
      { type: 'setDeviceDefaultLoad', deviceType, loadW: stored },
    ],
  }
}

/**
 * Plans the explicit "apply to existing" (spec §5.9 tier 2): devices of the type
 * drawing another load than its default lose their own load and so take the
 * default. A load kept by {@link planSetDeviceDefaultLoad} and one typed by
 * hand are the same thing in the document, so the command names the load to
 * replace; without `fromLoadW` every other load is replaced.
 */
export function planApplyDeviceDefaultLoad(
  document: PlanDocument,
  { deviceType, fromLoadW }: Extract<EditorCommand, { type: 'applyDeviceDefaultLoad' }>,
): DeviceDefaultPlan {
  const defaultW = effectiveDefaultLoad(deviceType, document.catalog_defaults).value
  const commands = document.devices.flatMap((device): EditorCommand[] => {
    if (device.type !== deviceType) return []
    const loadW = effectiveDeviceLoad(device, document.catalog_defaults)
    if (loadW === defaultW || (fromLoadW !== undefined && loadW !== fromLoadW)) return []
    return [{ type: 'updateDevice', deviceId: device.id, device: { ...device, load_w: null } }]
  })
  return { ok: true, commands }
}

/**
 * The devices `applyDeviceDefaultLoad` would change, counted by the load they
 * draw now, lightest first: what the user is shown before applying (spec E6).
 */
export function devicesAtOtherLoads(
  document: PlanDocument,
  deviceType: DeviceType,
): DevicesAtLoad[] {
  const defaultW = effectiveDefaultLoad(deviceType, document.catalog_defaults).value
  const counts = new Map<number, number>()
  for (const device of document.devices) {
    if (device.type !== deviceType) continue
    const loadW = effectiveDeviceLoad(device, document.catalog_defaults)
    if (loadW !== defaultW) counts.set(loadW, (counts.get(loadW) ?? 0) + 1)
  }
  return [...counts].map(([loadW, count]) => ({ loadW, count })).sort((a, b) => a.loadW - b.loadW)
}
