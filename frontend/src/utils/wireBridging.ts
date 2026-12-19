import type { Point, Wire } from '@/types/plan'

import { autoCurveControlPoints } from './geometry/wires'

/**
 * The wires that keep a circuit connected when one of its devices is deleted
 * and the user chose to reconnect (spec W5). Pure: the caller supplies fresh
 * ids and the engine applies the result.
 *
 * Rule, per circuit, over the wires touching `deviceId` on that circuit:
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
 * those far ends (the hub wire's for the hub end, the other wire's for the
 * other end), so the outer shape of the chain is kept; wires without exactly
 * two control points fall back to the auto-curve between the two devices (a
 * straight wire when a position does not resolve).
 */
export function planWireBridges(
  wires: readonly Wire[],
  deviceId: string,
  newId: () => string,
  positionOf: (deviceId: string) => Point | null = () => null,
): Wire[] {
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
        id: newId(),
        circuit_id: circuitId,
        from_device_id: hubId,
        to_device_id: otherId,
        control_points:
          hubPoint && otherPoint ? [hubPoint, otherPoint] : autoCurve(positionOf, hubId, otherId),
      })
    }
  }
  return bridges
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
