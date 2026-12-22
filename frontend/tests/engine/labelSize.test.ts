import { describe, expect, it } from 'vitest'

import { MAX_LABEL_SIZE_IN, MIN_LABEL_SIZE_IN, parseLabelSize } from '@/engine/labelSize'

describe('parseLabelSize (spec S7)', () => {
  it('reads inches, fractions and feet within the bounds', () => {
    expect(parseLabelSize('10')).toBe(10)
    expect(parseLabelSize('7.3"')).toBe(7.3)
    expect(parseLabelSize('4 1/2"')).toBe(4.5)
    expect(parseLabelSize(`1'6`)).toBe(18)
    expect(parseLabelSize(String(MIN_LABEL_SIZE_IN))).toBe(MIN_LABEL_SIZE_IN)
    expect(parseLabelSize(String(MAX_LABEL_SIZE_IN))).toBe(MAX_LABEL_SIZE_IN)
  })

  it.each(['', 'big', '0', '-6', '1/2', String(MAX_LABEL_SIZE_IN + 1)])('refuses "%s"', (text) => {
    expect(parseLabelSize(text)).toBeNull()
  })
})
