import { isSourceType } from '@/devices/catalog'
import type { Circuit, PlanDocument, Wire } from '@/types/plan'

/**
 * The one-circuit rule (spec C3): a device belongs to at most one circuit.
 *
 * - Sources (panel, feed from above/below: catalog `is_source`) are exempt,
 *   they feed many circuits.
 * - The data/low-voltage exception: those pseudo-circuits carry no load and no
 *   breaker, so they are not "a circuit" for the rule. A device may be on one
 *   `power` circuit AND one `data`/`low_voltage` pseudo-circuit (network jacks
 *   and vacuum inlets live on the latter); what it may not have is a second
 *   circuit of the same class, power or pseudo.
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
      .find((candidateCircuit) => candidateCircuit && sameClass(candidateCircuit, circuit))
    if (other) {
      return `A device belongs to at most one ${circuit.kind === 'power' ? 'circuit' : 'data/low-voltage circuit'}: this ${device.type.replaceAll('_', ' ')} is already on "${other.name}", not "${circuit.name}".`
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

/** Power circuits and the data/low-voltage pseudo-circuits are separate classes. */
function sameClass(a: Circuit, b: Circuit): boolean {
  return (a.kind === 'power') === (b.kind === 'power')
}
