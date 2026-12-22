import { parseFeetInches } from '@/utils/units'

/**
 * Bounds of a typed label size, in inches of plan space (spec S7): legible on
 * a detail at one end, a title across a whole floor at the other. The schema
 * accepts any number, so a plan may hold a size outside them.
 */
export const MIN_LABEL_SIZE_IN = 1
export const MAX_LABEL_SIZE_IN = 120

/**
 * Reads a typed label size (a bare number is inches), or `null` when it is not
 * a length within bounds.
 */
export function parseLabelSize(text: string): number | null {
  const sizeIn = parseFeetInches(text)
  if (sizeIn === null || sizeIn < MIN_LABEL_SIZE_IN || sizeIn > MAX_LABEL_SIZE_IN) return null
  return sizeIn
}
