import type { Point, Wire } from '@/types/plan'

import { autoCurveControlPoints } from './geometry/wires'

/**
 * The wires that keep each circuit connected when `removedIds` are deleted
 * together and the user chose to reconnect (spec W5). Pure: the caller supplies
 * fresh ids and the engine applies the result. No new wire touches a removed
 * device, and there are never more new wires than wires touching one.
 *
 * The devices are bridged around one after the other, so a chain of removed
 * devices is bridged across. Rule for one device, per circuit, over the wires
 * touching it on that circuit:
 * - one wire: nothing to bridge, the wire is simply dropped;
 * - two or more: the "hub" is the far end of the first wire arriving at the
 *   device (wires run source to load, so an arriving wire comes from the
 *   source side); with no arriving wire, the far end of the first wire. Every
 *   other far end is wired to the hub, so the devices stay connected as a tree
 *   (n wires become n - 1). For two wires this is the daisy-chain pass-through:
 *   the two neighbours get one wire between them.
 * - a far end that is the device itself, the hub itself, or already joined to
 *   the hub on that circuit gets no new wire.
 *
 * Each new wire's curve is built from the old wires' control points nearest
 * its two ends, so the outer shape of the chain is kept; when one of those
 * wires does not have exactly two control points it falls back to the
 * auto-curve between the two devices (a straight wire when a position does not
 * resolve).
 */
export function planWireBridges(
  wires: readonly Wire[],
  removedIds: Iterable<string>,
  newId: () => string,
  positionOf: (deviceId: string) => Point | null = () => null,
): Wire[] {
  const existing = new Set(wires)
  let remaining = [...wires]
  for (const deviceId of removedIds) remaining = bridgeAround(remaining, deviceId)
  return remaining
    .filter((wire) => !existing.has(wire))
    .map((bridge) => ({
      ...bridge,
      id: newId(),
      control_points:
        bridge.control_points.length === 2
          ? bridge.control_points
          : autoCurve(positionOf, bridge.from_device_id, bridge.to_device_id),
    }))
}

/**
 * `wires` with those touching `deviceId` replaced by its bridges. The bridges
 * have no id yet, and no control points when they need the auto-curve.
 */
function bridgeAround(wires: readonly Wire[], deviceId: string): Wire[] {
  const touching = wires.filter(
    (wire) => wire.from_device_id === deviceId || wire.to_device_id === deviceId,
  )
  const circuitIds = [...new Set(touching.map((wire) => wire.circuit_id))]
  const bridges: Wire[] = []
  for (const circuitId of circuitIds) {
    const group = touching.filter((wire) => wire.circuit_id === circuitId)
    if (group.length < 2) continue
    const hubWire = group.find((wire) => wire.to_device_id === deviceId) ?? group[0]
    const hubId = farEnd(hubWire, deviceId)
    const joined = new Set(
      wires
        .filter((wire) => wire.circuit_id === circuitId)
        .flatMap((wire) =>
          wire.from_device_id === hubId
            ? [wire.to_device_id]
            : wire.to_device_id === hubId
              ? [wire.from_device_id]
              : [],
        ),
    )
    for (const wire of group) {
      if (wire === hubWire) continue
      const otherId = farEnd(wire, deviceId)
      if (otherId === deviceId || hubId === deviceId || otherId === hubId || joined.has(otherId)) {
        continue
      }
      joined.add(otherId)
      const hubPoint = pointNear(hubWire, hubId)
      const otherPoint = pointNear(wire, otherId)
      bridges.push({
        id: '',
        circuit_id: circuitId,
        from_device_id: hubId,
        to_device_id: otherId,
        control_points: hubPoint && otherPoint ? [hubPoint, otherPoint] : [],
      })
    }
  }
  return [...wires.filter((wire) => !touching.includes(wire)), ...bridges]
}

function autoCurve(
  positionOf: (deviceId: string) => Point | null,
  fromId: string,
  toId: string,
): Point[] {
  const from = positionOf(fromId)
  const to = positionOf(toId)
  return from && to ? autoCurveControlPoints(from, to) : []
}

function farEnd(wire: Wire, deviceId: string): string {
  return wire.from_device_id === deviceId ? wire.to_device_id : wire.from_device_id
}

/** The wire's control point closest to its end at `endDeviceId`, when it has the usual two. */
function pointNear(wire: Wire, endDeviceId: string): Point | null {
  if (wire.control_points.length !== 2) return null
  return wire.from_device_id === endDeviceId ? wire.control_points[0] : wire.control_points[1]
}
