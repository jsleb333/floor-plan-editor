import type { Point } from '@/types/plan'

/** Default grid size in inches (spec §3), used until the user picks another. */
export const DEFAULT_GRID_SIZE_IN = 3

/** Spacing of the heavier grid lines: one per foot, like the rulers (spec §3). */
export const MAJOR_GRID_IN = 12

/** The grid sizes on offer (spec §5.9 tier 1): whole-inch divisors of a foot, so lines land on every foot. */
export const GRID_SIZE_CHOICES_IN: readonly number[] = [1, 2, 3, 4, 6, 12]

/** The multiple of `gridSizeIn` nearest to a length. */
export function roundToGrid(valueIn: number, gridSizeIn: number): number {
  return Math.round(valueIn / gridSizeIn) * gridSizeIn
}

/** The grid point nearest to `point`. */
export function roundPointToGrid(point: Point, gridSizeIn: number): Point {
  return { x: roundToGrid(point.x, gridSizeIn), y: roundToGrid(point.y, gridSizeIn) }
}
