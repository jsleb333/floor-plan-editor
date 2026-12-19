import { describe, expect, it } from 'vitest'
import { ref } from 'vue'

import { splittableVertices, useWallSplitPick } from '@/composables/useWallSplitPick'
import type { PlanDocument } from '@/types/plan'
import { makeDocument, makeOpening, makeWall } from '../helpers/planFactory'

/** An open L: 10' east then 8' south, 6" thick, centred; a door on the first segment. */
function lDocument(): PlanDocument {
  return makeDocument({
    walls: [
      makeWall({
        id: 'l',
        vertices: [
          { x: 0, y: 0 },
          { x: 120, y: 0 },
          { x: 120, y: 96 },
        ],
        thickness_in: 6,
      }),
    ],
    openings: [makeOpening({ wall_id: 'l', segment_index: 0, t: 40, width_in: 30 })],
  })
}

/** The pick at 1 px per inch, so pixel radii read as inches. */
function setup(document: PlanDocument = lDocument()) {
  return useWallSplitPick({ document: ref(document), pixelsPerInch: ref(1) })
}

describe('splittableVertices', () => {
  it('offers the interior vertices of an open wall, every vertex of a closed one', () => {
    expect(
      splittableVertices(
        makeWall({
          vertices: [
            { x: 0, y: 0 },
            { x: 9, y: 0 },
          ],
        }),
      ),
    ).toEqual([])
    expect(splittableVertices(lDocument().walls[0])).toEqual([1])
    expect(
      splittableVertices(
        makeWall({
          vertices: [
            { x: 0, y: 0 },
            { x: 9, y: 0 },
            { x: 9, y: 9 },
          ],
          closed: true,
        }),
      ),
    ).toEqual([0, 1, 2])
  })
})

describe('useWallSplitPick', () => {
  it('shows nothing until armed', () => {
    const pick = setup()
    pick.setCursor({ x: 90, y: 1 })

    expect(pick.target.value).toBeNull()
  })

  it('previews a cut across the body where the cursor projects onto the armed wall', () => {
    const pick = setup()
    pick.arm('l')
    pick.setCursor({ x: 90, y: 2 })

    expect(pick.target.value).toEqual({
      wallId: 'l',
      at: { segment_index: 0, t: 90 },
      point: { x: 90, y: 0 },
      tick: { a: { x: 90, y: -3 }, b: { x: 90, y: 3 } },
      refusal: null,
    })
  })

  it('snaps to a vertex near the cursor', () => {
    const pick = setup()
    pick.arm('l')
    pick.setCursor({ x: 114, y: 1 })

    expect(pick.target.value).toMatchObject({ at: { vertex_index: 1 }, point: { x: 120, y: 0 } })
    expect(pick.target.value?.tick).toBeNull()
  })

  it('says why a cut would be refused before the click', () => {
    const pick = setup()
    pick.arm('l')
    pick.setCursor({ x: 40, y: 0 })

    expect(pick.target.value?.refusal).toMatch(/door/i)
  })

  it('ignores a cursor away from the wall', () => {
    const pick = setup()
    pick.arm('l')
    pick.setCursor({ x: 60, y: 40 })

    expect(pick.target.value).toBeNull()
  })

  it('previews a vertex chosen from the Inspector without being armed, until released', () => {
    const pick = setup()
    pick.preview('l', { vertex_index: 1 })

    expect(pick.target.value).toMatchObject({ wallId: 'l', point: { x: 120, y: 0 } })
    pick.preview('l', null)
    expect(pick.target.value).toBeNull()
  })

  it('shows nothing once the armed wall is gone', () => {
    const document = ref(lDocument())
    const pick = useWallSplitPick({ document, pixelsPerInch: ref(1) })
    pick.arm('l')
    pick.setCursor({ x: 90, y: 0 })
    document.value = makeDocument()

    expect(pick.target.value).toBeNull()
  })
})
