import { describe, expect, it } from 'vitest'

import { deviceAtPoint } from '@/utils/hitTest'
import { makeDevice } from '../helpers/planFactory'

describe('deviceAtPoint', () => {
  const light = makeDevice({
    id: 'light',
    type: 'ceiling_light',
    attachment: null,
    position: { x: 0, y: 0 },
  })

  it('hits a device where its pictogram is drawn at the current scale (spec D4)', () => {
    // The nominal box is 12" wide; drawn at half size it spans ±3".
    expect(deviceAtPoint({ x: 2.5, y: 0 }, [light], [], 0.5)?.id).toBe('light')
    expect(deviceAtPoint({ x: 4, y: 0 }, [light], [], 0.5)).toBeNull()
    // Drawn at double size it spans ±12", well past its true-size box.
    expect(deviceAtPoint({ x: 10, y: 0 }, [light], [], 2)?.id).toBe('light')
  })

  it('still hits the true-size footprint of a sized device when its glyph draws small', () => {
    const heater = makeDevice({
      id: 'heater',
      type: 'water_heater',
      attachment: null,
      position: { x: 0, y: 0 },
    })

    // The 22" rectangle spans ±11"; the glyph at scale 0.5 only ±3".
    expect(deviceAtPoint({ x: 9, y: 9 }, [heater], [], 0.5)?.id).toBe('heater')
  })

  it('prefers the topmost (last drawn) device', () => {
    const top = makeDevice({
      id: 'top',
      type: 'outlet',
      attachment: null,
      position: { x: 1, y: 0 },
    })

    expect(deviceAtPoint({ x: 0.5, y: 0 }, [light, top], [])?.id).toBe('top')
  })
})
