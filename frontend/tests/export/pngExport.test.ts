import { describe, expect, it } from 'vitest'

import {
  MAX_PIXELS_PER_FOOT,
  MAX_TOTAL_PIXELS,
  MIN_PIXELS_PER_FOOT,
  PIXELS_PER_FOOT_PRESETS,
  largestPixelsPerFoot,
  measurePng,
  parsePixelsPerFoot,
  pngPixelSize,
} from '@/export/pngExport'

describe('pngPixelSize', () => {
  it('scales real inches to pixels for each preset density', () => {
    // A 10' x 10' content area = 120" x 120".
    expect(pngPixelSize(120, 120, 12)).toEqual({ width: 120, height: 120 })
    expect(pngPixelSize(120, 120, 24)).toEqual({ width: 240, height: 240 })
    expect(pngPixelSize(120, 120, 48)).toEqual({ width: 480, height: 480 })
  })

  it('offers the 12/24/48 presets', () => {
    expect([...PIXELS_PER_FOOT_PRESETS]).toEqual([12, 24, 48])
  })

  it('rounds to at least 1px on each axis', () => {
    expect(pngPixelSize(1, 1, 12)).toEqual({ width: 1, height: 1 })
  })

  it('throws when the total pixel count exceeds the cap', () => {
    const hugeInches = Math.sqrt(MAX_TOTAL_PIXELS) * 12 // px-per-inch is 1 at 12 ppf
    expect(() => pngPixelSize(hugeInches, hugeInches, 48)).toThrow(/exceeds/)
  })

  it('throws on non-positive inputs', () => {
    expect(() => pngPixelSize(0, 100, 24)).toThrow(/positive/)
    expect(() => pngPixelSize(100, -1, 24)).toThrow(/positive/)
    expect(() => pngPixelSize(100, 100, 0)).toThrow(/positive/)
  })
})

describe('measurePng', () => {
  it('sizes an image over the cap instead of throwing, and flags it', () => {
    expect(measurePng(1200, 600, 30)).toEqual({ width: 3000, height: 1500, fits: true })
    expect(measurePng(1200, 600, 120)).toEqual({ width: 12000, height: 6000, fits: false })
  })
})

describe('largestPixelsPerFoot', () => {
  it.each([
    [1200, 1200],
    [1234.5, 678.9],
    [20000, 90],
  ])('fits a %d by %d inch sheet, and a tenth more does not', (widthIn, heightIn) => {
    const largest = largestPixelsPerFoot(widthIn, heightIn)

    expect(largest).not.toBeNull()
    expect(measurePng(widthIn, heightIn, largest ?? 0).fits).toBe(true)
    expect(measurePng(widthIn, heightIn, (largest ?? 0) + 0.1).fits).toBe(false)
  })

  it('never offers more than the largest scale accepted', () => {
    expect(largestPixelsPerFoot(12, 12)).toBe(MAX_PIXELS_PER_FOOT)
  })

  it('is null for a sheet too large at every accepted scale', () => {
    expect(largestPixelsPerFoot(1e6, 1e6)).toBeNull()
  })
})

describe('parsePixelsPerFoot', () => {
  it('reads whole and decimal scales within the bounds', () => {
    expect(parsePixelsPerFoot(' 100 ')).toBe(100)
    expect(parsePixelsPerFoot('37.5')).toBe(37.5)
    expect(parsePixelsPerFoot(String(MIN_PIXELS_PER_FOOT))).toBe(MIN_PIXELS_PER_FOOT)
    expect(parsePixelsPerFoot(String(MAX_PIXELS_PER_FOOT))).toBe(MAX_PIXELS_PER_FOOT)
  })

  it.each([
    '',
    '0',
    '-24',
    'big',
    '24px',
    'Infinity',
    'NaN',
    '0.5',
    String(MAX_PIXELS_PER_FOOT + 1),
  ])('refuses "%s"', (text) => {
    expect(parsePixelsPerFoot(text)).toBeNull()
  })
})
