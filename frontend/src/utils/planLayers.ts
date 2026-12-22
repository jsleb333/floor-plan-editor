/** The four whole-plan layers that can be hidden and locked (spec E7). */
export type PlanLayer = 'structure' | 'devices' | 'annotations' | 'guides'

const LAYER_OF_ELEMENT_KIND: Readonly<Record<string, PlanLayer>> = {
  wall: 'structure',
  opening: 'structure',
  stairs: 'structure',
  device: 'devices',
  wire: 'devices',
  label: 'annotations',
  dimension: 'annotations',
  guide: 'guides',
}

const LAYER_OF_TOOL: Readonly<Record<string, PlanLayer>> = {
  wall: 'structure',
  door: 'structure',
  window: 'structure',
  stairs: 'structure',
  device: 'devices',
  wire: 'devices',
  label: 'annotations',
  dimension: 'annotations',
  measure: 'guides',
}

/**
 * The layer a selectable element belongs to, or null when it has none of the
 * four (the underlay keeps its own document-level visibility and lock).
 */
export function layerOfElementKind(kind: string): PlanLayer | null {
  return LAYER_OF_ELEMENT_KIND[kind] ?? null
}

/** The layer a placement tool writes to, or null for tools that edit none (select, calibrate). */
export function layerOfTool(tool: string): PlanLayer | null {
  return LAYER_OF_TOOL[tool] ?? null
}
