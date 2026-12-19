import type { Point } from '@/types/plan'

import { CliError } from './io'

/** The raw option values of one invocation, as `parseArgs` returns them. */
export type OptionValues = Readonly<Record<string, string | boolean | undefined>>

/** A string option, or `null` when absent. */
export function stringOption(values: OptionValues, name: string): string | null {
  const value = values[name]
  return typeof value === 'string' ? value : null
}

/** A string option the command cannot do without. */
export function requiredString(values: OptionValues, name: string, purpose: string): string {
  const value = stringOption(values, name)
  if (value === null) throw new CliError(`Give --${name} ${purpose}.`)
  return value
}

/** A number option, or `null` when absent. */
export function numberOption(values: OptionValues, name: string): number | null {
  const value = stringOption(values, name)
  if (value === null) return null
  const number = Number(value)
  if (value.trim() === '' || !Number.isFinite(number)) {
    throw new CliError(`--${name} must be a number; got "${value}".`)
  }
  return number
}

/** A point written `x,y` in inches. */
export function parsePoint(text: string, option: string): Point {
  const parts = text.split(',').map((part) => part.trim())
  const [x, y] = parts.map(Number)
  if (
    parts.length !== 2 ||
    parts.some((part) => part === '') ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  ) {
    throw new CliError(`--${option} takes points written x,y in inches; got "${text}".`)
  }
  return { x, y }
}

/** Points written `x,y x,y ...` (spaces or semicolons between them). */
export function pointsOption(values: OptionValues, name: string): Point[] {
  const value = requiredString(values, name, 'as "x,y x,y ..." in inches')
  return value
    .split(/[\s;]+/)
    .filter((part) => part !== '')
    .map((part) => parsePoint(part, name))
}

/** A comma-separated list, or an empty list when absent. */
export function listOption(values: OptionValues, name: string): string[] {
  const value = stringOption(values, name)
  if (value === null) return []
  return value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
}
