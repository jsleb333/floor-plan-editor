import { describe, expect, it } from 'vitest'

import {
  dimensionHitTest,
  dimensionLayout,
  dimensionOffsetFor,
  labelBounds,
  labelCorners,
  labelFontSizeIn,
} from '@/utils/geometry'
import { labelAtPoint } from '@/utils/hitTest'
import { makeDimension, makeLabel } from '../../helpers/planFactory'

describe('dimensionLayout', () => {
  it('offsets the dimension line perpendicular to p1 -> p2 and measures live', () => {
    const layout = dimensionLayout(makeDimension({ offset_in: 12 }))

    // Travel +x; positive offset is left of travel = up-screen (-y).
    expect(layout?.line).toEqual({ a: { x: 0, y: -12 }, b: { x: 120, y: -12 } })
    expect(layout?.distanceIn).toBe(120)
    expect(layout?.textAngleDeg).toBe(0)
    expect(layout?.textAnchor).toEqual({ x: 60, y: -14.5 })
  })

  it('runs extension lines from each anchor toward the offset side with an overshoot', () => {
    const layout = dimensionLayout(makeDimension({ offset_in: 12 }))

    expect(layout?.extensions).toEqual([
      { a: { x: 0, y: -1.5 }, b: { x: 0, y: -14 } },
      { a: { x: 120, y: -1.5 }, b: { x: 120, y: -14 } },
    ])
  })

  it('flips to the other side for a negative offset', () => {
    const layout = dimensionLayout(makeDimension({ offset_in: -12 }))

    expect(layout?.line.a).toEqual({ x: 0, y: 12 })
    expect(layout?.extensions[0].a).toEqual({ x: 0, y: 1.5 })
    expect(layout?.extensions[0].b).toEqual({ x: 0, y: 14 })
  })

  it('keeps the text upright for right-to-left dimensions', () => {
    const layout = dimensionLayout(makeDimension({ p1: { x: 120, y: 0 }, p2: { x: 0, y: 0 } }))

    expect(layout?.textAngleDeg).toBe(0)
  })

  it('updates the measured distance when an anchor moves', () => {
    const layout = dimensionLayout(makeDimension({ p2: { x: 90, y: 0 } }))

    expect(layout?.distanceIn).toBe(90)
  })

  it('returns null for coincident anchors', () => {
    expect(dimensionLayout(makeDimension({ p2: { x: 0, y: 0 } }))).toBeNull()
  })
})

describe('dimensionOffsetFor', () => {
  it('returns the signed perpendicular distance of the cursor from p1 -> p2', () => {
    const dimension = makeDimension()

    expect(dimensionOffsetFor(dimension, { x: 60, y: -20 })).toBe(20)
    expect(dimensionOffsetFor(dimension, { x: 60, y: 5 })).toBe(-5)
  })
})

describe('dimensionHitTest', () => {
  it('hits on the dimension line and misses far away', () => {
    const dimension = makeDimension({ offset_in: 12 })

    expect(dimensionHitTest(dimension, { x: 60, y: -12.5 }, 1)).toBe(true)
    expect(dimensionHitTest(dimension, { x: 60, y: 30 }, 1)).toBe(false)
  })
})

describe('labelCorners', () => {
  it('is the unrotated text box when the label is horizontal', () => {
    const label = makeLabel({ position: { x: 10, y: 20 }, text: 'Room', size_in: 8 })
    const bounds = labelBounds(label)

    expect(labelCorners(label)).toEqual([
      { x: bounds.minX, y: bounds.minY },
      { x: bounds.maxX, y: bounds.minY },
      { x: bounds.maxX, y: bounds.maxY },
      { x: bounds.minX, y: bounds.maxY },
    ])
  })

  it('turns the box about the anchor, clockwise on screen like SVG rotate()', () => {
    const label = makeLabel({ position: { x: 10, y: 20 }, text: 'Room', rotation_deg: 90 })
    const width = labelBounds(makeLabel({ position: { x: 10, y: 20 }, text: 'Room' })).maxX - 10

    const [topStart, , farEnd] = labelCorners(label)

    // Text now runs downward from the anchor: the baseline end is (10, 20 + width).
    expect(topStart.x).toBeCloseTo(10 + 8, 10)
    expect(topStart.y).toBeCloseTo(20, 10)
    expect(farEnd.y).toBeGreaterThan(20 + width - 1)
  })
})

describe('labelBounds', () => {
  it('encloses the rotated box, so a vertical label is tall rather than wide', () => {
    const flat = labelBounds(makeLabel({ position: { x: 0, y: 0 }, text: 'Long room name' }))
    const upright = labelBounds(
      makeLabel({ position: { x: 0, y: 0 }, text: 'Long room name', rotation_deg: 90 }),
    )

    expect(upright.maxY - upright.minY).toBeCloseTo(flat.maxX - flat.minX, 8)
    expect(upright.maxX - upright.minX).toBeCloseTo(flat.maxY - flat.minY, 8)
    expect(upright.minY).toBeCloseTo(0, 8)
  })

  it('approximates the rendered text box from the baseline anchor', () => {
    const label = makeLabel({ position: { x: 10, y: 20 }, text: 'Room', size_in: 8 })
    const bounds = labelBounds(label)
    const em = labelFontSizeIn(8)

    expect(bounds.minX).toBe(10)
    expect(bounds.minY).toBe(12)
    expect(bounds.maxX).toBeCloseTo(10 + 4 * em * 0.55, 10)
    expect(bounds.maxY).toBeCloseTo(20 + em * 0.25, 10)
  })
})

describe('labelAtPoint on a rotated label', () => {
  it('hits along the turned text and misses where the horizontal box used to be', () => {
    const label = makeLabel({
      position: { x: 100, y: 100 },
      text: 'Long room name',
      rotation_deg: 90,
    })

    expect(labelAtPoint({ x: 104, y: 150 }, [label])).toBe(label)
    expect(labelAtPoint({ x: 150, y: 96 }, [label])).toBeNull()
  })
})

describe('labelAtPoint on a custom size', () => {
  it('follows the size of a rotated label', () => {
    const at = { position: { x: 100, y: 100 }, text: 'Room', rotation_deg: 90 }
    const small = makeLabel({ ...at, size_in: 3.5 })
    const large = makeLabel({ ...at, size_in: 37.5 })

    // Text runs downward from the anchor, its cap height reaching out to +x.
    const beyondSmall = { x: 130, y: 150 }
    expect(labelAtPoint(beyondSmall, [small])).toBeNull()
    expect(labelAtPoint(beyondSmall, [large])).toBe(large)
    expect(labelAtPoint({ x: 140, y: 150 }, [large])).toBeNull()
  })
})
