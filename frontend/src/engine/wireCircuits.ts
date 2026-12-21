import { isSourceType } from '@/devices/catalog'
import type { PlanDocument, Wire } from '@/types/plan'

/**
 * The one-circuit rule (spec C3): a device belongs to at most one circuit.
 *
 * - Sources (panel, feed from above/below: catalog `is_source`) are exempt,
 *   they feed many circuits.
 * - Any other device is on at most ONE circuit of any kind. The C3 exception
 *   only says where network jacks and vacuum inlets go (onto `data` /
 *   `low_voltage` pseudo-circuits that carry no load and no breaker, instead
 *   of a power circuit); it is not a licence for a second circuit.
 *
 * The rule governs edits only: plans that already break it open and stay
 * editable (the circuits panel keeps warning about them), and an edit that
 * touches neither the circuit nor an endpoint of a wire is never refused.
 *
 * @returns Why `wire` would break the rule, or `null` when it does not. With
 *   `replacesWireId`, the wire of that id is treated as removed first.
 */
export function wireCircuitRefusal(
  document: PlanDocument,
  wire: Wire,
  replacesWireId: string | null = null,
): string | null {
  const circuitById = new Map(document.circuits.map((circuit) => [circuit.id, circuit]))
  const circuit = circuitById.get(wire.circuit_id)
  if (!circuit) return null
  const devicesById = new Map(document.devices.map((device) => [device.id, device]))
  for (const deviceId of new Set([wire.from_device_id, wire.to_device_id])) {
    const device = devicesById.get(deviceId)
    if (!device || isSourceType(device.type)) continue
    const other = document.wires
      .filter(
        (candidate) =>
          candidate.id !== replacesWireId &&
          candidate.circuit_id !== circuit.id &&
          (candidate.from_device_id === deviceId || candidate.to_device_id === deviceId),
      )
      .map((candidate) => circuitById.get(candidate.circuit_id))
      .find((candidateCircuit) => candidateCircuit !== undefined)
    if (other) {
      return `A device belongs to at most one circuit: this ${device.type.replaceAll('_', ' ')} is already on "${other.name}", not "${circuit.name}".`
    }
  }
  return null
}

/**
 * Whether the wire tool may end a wire on `deviceId` on `circuitId` from
 * `fromDeviceId`; `null` when allowed, else the refusal reason.
 */
export function wireTargetRefusal(
  document: PlanDocument,
  circuitId: string,
  fromDeviceId: string,
  toDeviceId: string,
): string | null {
  return wireCircuitRefusal(document, {
    id: '',
    circuit_id: circuitId,
    from_device_id: fromDeviceId,
    to_device_id: toDeviceId,
    control_points: [],
  })
}
