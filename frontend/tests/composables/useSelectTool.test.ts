import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'

import { useSelectTool } from '@/composables/useSelectTool'
import type { UseSelectToolReturn } from '@/composables/useSelectTool'
import type { SnapSettings } from '@/composables/useSnapping'
import { adoptRelations } from '@/engine/planEngine'
import type { SegmentEditRefusal } from '@/engine/wallSegments'
import { getPlan, savePlanDocument } from '@/persistence/plans'
import { UNDERLAY_ELEMENT_ID, useEditorStore } from '@/stores/editor'
import type { Guide, Joint, PlanDocument, Point, Wall } from '@/types/plan'
import type { ImageSize } from '@/utils/imageSize'
import { underlayToWorld } from '@/utils/underlay'
import {
  makeCircuit,
  makeDevice,
  makeDimension,
  makeDocument,
  makeLabel,
  makeOpening,
  makePlan,
  makeStairs,
  makeUnderlay,
  makeWall,
  makeWire,
} from '../helpers/planFactory'

vi.mock('@/persistence/plans')

const NO_MODIFIERS = { shift: false, alt: false, ctrl: false }
const SHIFT = { shift: true, alt: false, ctrl: false }
const CTRL = { shift: false, alt: false, ctrl: true }

describe('useSelectTool', () => {
  let snapSettings: SnapSettings
  const onSegmentEdit = vi.fn<(refusal: SegmentEditRefusal | null) => void>()

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
    snapSettings = { grid: ref(false), angle: ref(true), walls: ref(false) }
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function setupDocument(
    overrides: Partial<PlanDocument>,
    imageSize: ImageSize | null = null,
    isKindEditable: (kind: string) => boolean = () => true,
  ): Promise<{ store: ReturnType<typeof useEditorStore>; tool: UseSelectToolReturn }> {
    vi.mocked(getPlan).mockResolvedValue(makePlan({ document: makeDocument(overrides) }))
    const store = useEditorStore()
    await store.loadPlan('plan-1')
    const tool = useSelectTool({
      store,
      walls: computed(() => store.document?.walls ?? []),
      openings: computed(() => store.document?.openings ?? []),
      stairs: computed(() => store.document?.stairs ?? []),
      labels: computed(() => store.document?.labels ?? []),
      dimensions: computed(() => store.resolvedDimensions),
      devices: computed(() => store.document?.devices ?? []),
      wires: computed(() => store.document?.wires ?? []),
      isCircuitWiresVisible: () => true,
      isKindEditable,
      guideLines: computed(() => store.guideLines),
      network: computed(() => store.wallNetwork),
      underlay: computed(() => store.document?.underlay ?? null),
      underlayImageSize: ref(imageSize),
      pixelsPerInch: ref(2),
      snapSettings,
      onSegmentEdit,
    })
    return { store, tool }
  }

  async function setup(
    walls: Wall[],
  ): Promise<{ store: ReturnType<typeof useEditorStore>; tool: UseSelectToolReturn }> {
    return setupDocument({ walls })
  }

  function click(tool: UseSelectToolReturn, x: number, y: number, shift = false): void {
    tool.onPointerDown({ x, y }, shift ? SHIFT : NO_MODIFIERS)
    tool.onPointerUp({ x, y })
  }

  it('selects a wall on click of its body and deselects on empty click', async () => {
    const { store, tool } = await setup([makeWall({ id: 'a' })])

    click(tool, 60, 0.5)
    expect(store.selectedWallIds).toEqual(new Set(['a']))

    click(tool, 500, 500)
    expect(store.selectedWallIds.size).toBe(0)
  })

  describe('drags on a custom grid size', () => {
    const DRAG = { from: { x: 0, y: 200 }, to: { x: 17, y: 208 } }

    function drag(tool: UseSelectToolReturn, from: Point, to: Point): void {
      tool.onPointerDown(from, NO_MODIFIERS)
      tool.onPointerMove(to)
      tool.onPointerUp(to)
    }

    beforeEach(() => {
      snapSettings = { ...snapSettings, grid: ref(true), gridSizeIn: ref(12) }
    })

    it('moves a label by whole grid steps', async () => {
      const { store, tool } = await setupDocument({
        labels: [makeLabel({ id: 'l', position: { ...DRAG.from } })],
      })

      click(tool, DRAG.from.x, DRAG.from.y)
      drag(tool, DRAG.from, DRAG.to)

      expect(store.document?.labels[0].position).toEqual({ x: 12, y: 212 })
    })

    it('moves a free device by whole grid steps', async () => {
      const { store, tool } = await setupDocument({
        devices: [
          makeDevice({
            id: 'd',
            type: 'ceiling_light',
            attachment: null,
            position: { ...DRAG.from },
          }),
        ],
      })

      click(tool, DRAG.from.x, DRAG.from.y)
      drag(tool, DRAG.from, DRAG.to)

      expect(store.document?.devices[0].position).toEqual({ x: 12, y: 212 })
    })

    it('offsets a wall segment by whole grid steps', async () => {
      const { store, tool } = await setup([makeWall({ id: 'a' })])

      click(tool, 60, 0.5)
      drag(tool, { x: 60, y: 0 }, { x: 60, y: 17 })

      expect(store.document?.walls[0].vertices.map((vertex) => vertex.y)).toEqual([12, 12])
    })
  })

  describe('layers that are hidden or locked', () => {
    const structureOff = (kind: string): boolean => !['wall', 'opening', 'stairs'].includes(kind)

    it('does not hit-test their elements, but still hits the other layers', async () => {
      const { store, tool } = await setupDocument(
        {
          walls: [makeWall({ id: 'a' })],
          labels: [makeLabel({ id: 'l', position: { x: 60, y: 40 } })],
        },
        null,
        structureOff,
      )

      click(tool, 60, 0.5)
      expect(store.selectedWallIds.size).toBe(0)

      click(tool, 60, 40)
      expect(store.isSelected({ kind: 'label', id: 'l' })).toBe(true)
    })

    it('leaves their elements out of a rubber band', async () => {
      const { store, tool } = await setupDocument(
        { walls: [makeWall({ id: 'a' })] },
        null,
        structureOff,
      )

      tool.onPointerDown({ x: -10, y: -10 }, NO_MODIFIERS)
      tool.onPointerMove({ x: 130, y: 50 })
      tool.onPointerUp({ x: 130, y: 50 })

      expect(store.selectedWallIds.size).toBe(0)
    })

    it('does not nudge elements that slipped into the selection', async () => {
      const { store, tool } = await setupDocument(
        { walls: [makeWall({ id: 'a' })] },
        null,
        structureOff,
      )
      store.select([{ kind: 'wall', id: 'a' }])

      expect(tool.nudge(1, 0, false)).toBe(false)
      expect(store.document?.walls[0].vertices[0].x).toBe(0)
    })
  })

  it('toggles membership on shift-click', async () => {
    const walls = [
      makeWall({ id: 'a' }),
      makeWall({
        id: 'b',
        vertices: [
          { x: 0, y: 100 },
          { x: 120, y: 100 },
        ],
      }),
    ]
    const { store, tool } = await setup(walls)

    click(tool, 60, 0.5)
    click(tool, 60, 100, true)
    expect(store.selectedWallIds).toEqual(new Set(['a', 'b']))

    click(tool, 60, 100, true)
    expect(store.selectedWallIds).toEqual(new Set(['a']))
  })

  it('selects walls intersecting a rubber band, additively with shift', async () => {
    const walls = [
      makeWall({ id: 'a' }),
      makeWall({
        id: 'b',
        vertices: [
          { x: 0, y: 100 },
          { x: 120, y: 100 },
        ],
      }),
    ]
    const { store, tool } = await setup(walls)

    tool.onPointerDown({ x: -10, y: -10 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 130, y: 50 })
    expect(tool.preview.value.band).not.toBeNull()
    tool.onPointerUp({ x: 130, y: 50 })
    expect(store.selectedWallIds).toEqual(new Set(['a']))

    tool.onPointerDown({ x: -10, y: 80 }, SHIFT)
    tool.onPointerMove({ x: 130, y: 120 })
    tool.onPointerUp({ x: 130, y: 120 })
    expect(store.selectedWallIds).toEqual(new Set(['a', 'b']))
  })

  it('clears the selection on Escape', async () => {
    const { store, tool } = await setup([makeWall({ id: 'a' })])
    click(tool, 60, 0.5)

    expect(tool.handleKey('Escape')).toBe(true)
    expect(store.selectedWallIds.size).toBe(0)
    expect(tool.handleKey('Escape')).toBe(false)
  })

  it('nudges the selection by 1 inch (12 with Shift) as one undo step per keypress', async () => {
    const { store, tool } = await setup([makeWall({ id: 'a' })])
    store.select([{ kind: 'wall', id: 'a' }])

    expect(tool.nudge(1, 0, false)).toBe(true)
    expect(store.document?.walls[0]?.vertices).toEqual([
      { x: 1, y: 0 },
      { x: 121, y: 0 },
    ])

    tool.nudge(0, 1, true)
    expect(store.document?.walls[0]?.vertices).toEqual([
      { x: 1, y: 12 },
      { x: 121, y: 12 },
    ])

    store.undo()
    expect(store.document?.walls[0]?.vertices).toEqual([
      { x: 1, y: 0 },
      { x: 121, y: 0 },
    ])
    store.undo()
    expect(store.document?.walls[0]?.vertices).toEqual([
      { x: 0, y: 0 },
      { x: 120, y: 0 },
    ])
    expect(store.canUndo).toBe(false)
  })

  it('refuses to nudge walls with locked segments, flashing the lock', async () => {
    const { store, tool } = await setup([makeWall({ id: 'a', locked_segments: [0] })])
    store.select([{ kind: 'wall', id: 'a' }])

    expect(tool.nudge(1, 0, false)).toBe(true)
    expect(store.document?.walls[0]?.vertices[0]).toEqual({ x: 0, y: 0 })
    expect(tool.preview.value.lockFlash).toEqual({ wallId: 'a', segments: [0] })
    expect(store.canUndo).toBe(false)
  })

  it('drags a segment parallel to itself as a single undo step', async () => {
    const { store, tool } = await setup([makeWall({ id: 'a' })])
    store.select([{ kind: 'wall', id: 'a' }])

    tool.onPointerDown({ x: 60, y: 0.5 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 60, y: 10.5 })
    tool.onPointerMove({ x: 60, y: 20.5 })
    expect(tool.isDragging.value).toBe(true)
    expect(store.document?.walls[0]?.vertices).toEqual([
      { x: 0, y: 20 },
      { x: 120, y: 20 },
    ])
    tool.onPointerUp({ x: 60, y: 20.5 })

    store.undo()
    expect(store.document?.walls[0]?.vertices).toEqual([
      { x: 0, y: 0 },
      { x: 120, y: 0 },
    ])
    expect(store.canUndo).toBe(false)
  })

  it('stretches adjacent segments, directions preserved, when a middle segment drags', async () => {
    // U-shape: dragging the bottom moves it down; both vertical arms stretch.
    const wall = makeWall({
      id: 'u',
      vertices: [
        { x: 0, y: -50 },
        { x: 0, y: 0 },
        { x: 120, y: 0 },
        { x: 120, y: -50 },
      ],
    })
    const { store, tool } = await setup([wall])
    store.select([{ kind: 'wall', id: 'u' }])

    tool.onPointerDown({ x: 60, y: 0.5 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 60, y: 24.5 })
    tool.onPointerUp({ x: 60, y: 24.5 })

    expect(store.document?.walls[0]?.vertices).toEqual([
      { x: 0, y: -50 },
      { x: 0, y: 24 },
      { x: 120, y: 24 },
      { x: 120, y: -50 },
    ])
  })

  it('aborts a drag on Escape, restoring the original geometry with no undo entry', async () => {
    const { store, tool } = await setup([makeWall({ id: 'a' })])
    store.select([{ kind: 'wall', id: 'a' }])

    tool.onPointerDown({ x: 60, y: 0.5 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 60, y: 20.5 })
    expect(tool.handleKey('Escape')).toBe(true)

    expect(store.document?.walls[0]?.vertices).toEqual([
      { x: 0, y: 0 },
      { x: 120, y: 0 },
    ])
    expect(tool.isDragging.value).toBe(false)
    expect(store.canUndo).toBe(false)
  })

  it('refuses to drag a locked segment, flashing it', async () => {
    const { store, tool } = await setup([makeWall({ id: 'a', locked_segments: [0] })])
    store.select([{ kind: 'wall', id: 'a' }])

    tool.onPointerDown({ x: 60, y: 0.5 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 60, y: 20.5 })

    expect(tool.isDragging.value).toBe(false)
    expect(tool.preview.value.lockFlash).toEqual({ wallId: 'a', segments: [0] })
    expect(store.document?.walls[0]?.vertices[0]).toEqual({ x: 0, y: 0 })
  })

  it('drags an open-chain end vertex along the allowed direction through its neighbour', async () => {
    const { store, tool } = await setup([makeWall({ id: 'a' })])
    store.select([{ kind: 'wall', id: 'a' }])

    tool.onPointerDown({ x: 120, y: 0 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 100, y: 5 })
    tool.onPointerUp({ x: 100, y: 5 })

    expect(store.document?.walls[0]?.vertices).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ])
    store.undo()
    expect(store.document?.walls[0]?.vertices[1]).toEqual({ x: 120, y: 0 })
    expect(store.canUndo).toBe(false)
  })

  describe('the corner where a wall starts and ends (spec S3)', () => {
    /** A 120 x 80 room as splitting a closed wall at (120, 80) leaves it. */
    function openedRoom(overrides: Partial<Wall> = {}): Wall {
      return makeWall({
        id: 'room',
        vertices: [
          { x: 120, y: 80 },
          { x: 0, y: 80 },
          { x: 0, y: 0 },
          { x: 120, y: 0 },
          { x: 120, y: 80 },
        ],
        ...overrides,
      })
    }

    function drag(tool: UseSelectToolReturn, from: Point, to: Point): void {
      tool.onPointerDown(from, NO_MODIFIERS)
      tool.onPointerMove(to)
      tool.onPointerUp(to)
    }

    it('shows one handle there, and one on every other vertex', async () => {
      const { store, tool } = await setup([openedRoom()])
      store.select([{ kind: 'wall', id: 'room' }])

      expect(tool.preview.value.handles.map((handle) => handle.point)).toEqual(
        openedRoom().vertices.slice(0, 4),
      )
    })

    it('moves both ends as a closed wall would move the corner, in one undo step', async () => {
      const { store, tool } = await setup([
        openedRoom(),
        makeWall({
          id: 'closed',
          closed: true,
          vertices: openedRoom()
            .vertices.slice(0, 4)
            .map(({ x, y }) => ({ x: x + 500, y })),
        }),
      ])

      store.select([{ kind: 'wall', id: 'closed' }])
      drag(tool, { x: 620, y: 80 }, { x: 618, y: 198 })
      const closedCorner = store.document?.walls[1].vertices[0] ?? { x: 0, y: 0 }
      expect(closedCorner).not.toEqual({ x: 620, y: 80 })
      store.undo()

      store.select([{ kind: 'wall', id: 'room' }])
      drag(tool, { x: 120, y: 80 }, { x: 118, y: 198 })
      const { vertices } = store.document?.walls[0] ?? openedRoom()
      expect(vertices[0].x).toBeCloseTo(closedCorner.x - 500, 9)
      expect(vertices[0].y).toBeCloseTo(closedCorner.y, 9)
      expect(vertices[4]).toEqual(vertices[0])
      expect(vertices.slice(1, 4)).toEqual(openedRoom().vertices.slice(1, 4))

      store.undo()
      expect(store.document?.walls[0].vertices).toEqual(openedRoom().vertices)
      expect(store.canUndo).toBe(false)
    })

    it.each([0, 3])('refuses the drag when segment %i, on either side, is locked', async (lock) => {
      const { store, tool } = await setup([openedRoom({ locked_segments: [lock] })])
      store.select([{ kind: 'wall', id: 'room' }])

      drag(tool, { x: 120, y: 80 }, { x: 118, y: 118 })

      expect(store.document?.walls[0].vertices).toEqual(openedRoom().vertices)
      expect(tool.preview.value.lockFlash).not.toBeNull()
    })

    it.each([
      ['first', { x: 60, y: 80 }, { x: 60, y: 100 }],
      ['last', { x: 120, y: 40 }, { x: 150, y: 40 }],
      ['second', { x: 0, y: 40 }, { x: -20, y: 40 }],
    ])('keeps the ring closed when its %s segment is dragged', async (_name, from, to) => {
      const { store, tool } = await setup([
        openedRoom(),
        makeWall({
          id: 'closed',
          closed: true,
          vertices: openedRoom()
            .vertices.slice(0, 4)
            .map(({ x, y }) => ({ x: x + 500, y })),
        }),
      ])
      store.select([{ kind: 'wall', id: 'closed' }])
      drag(tool, { x: from.x + 500, y: from.y }, { x: to.x + 500, y: to.y })
      const expected = (store.document?.walls[1].vertices ?? []).map(({ x, y }) => ({
        x: x - 500,
        y,
      }))
      expect(expected).not.toEqual(openedRoom().vertices.slice(0, 4))
      store.undo()

      store.select([{ kind: 'wall', id: 'room' }])
      drag(tool, from, to)

      expect(store.document?.walls[0].vertices).toEqual([...expected, expected[0]])
      store.undo()
      expect(store.document?.walls[0].vertices).toEqual(openedRoom().vertices)
    })

    it.each([
      ['first', { x: 60, y: 80 }, 3],
      ['last', { x: 120, y: 40 }, 0],
    ])(
      'refuses to drag the %s segment while the one across the corner is locked',
      async (...row) => {
        const [, from, lock] = row
        const { store, tool } = await setup([openedRoom({ locked_segments: [lock] })])
        store.select([{ kind: 'wall', id: 'room' }])

        drag(tool, from, { x: from.x + 20, y: from.y + 20 })

        expect(store.document?.walls[0].vertices).toEqual(openedRoom().vertices)
        expect(tool.preview.value.lockFlash?.segments).toEqual([lock])
      },
    )

    it('keeps the ring closed when the length of its first segment is typed', async () => {
      const { store, tool } = await setup([openedRoom()])
      click(tool, 60, 80)
      for (const key of ['1', '0', '0', 'Enter']) tool.handleKey(key)

      const { vertices } = store.document?.walls[0] ?? openedRoom()
      expect(Math.abs(vertices[1].x - vertices[0].x)).toBeCloseTo(100)
      expect(vertices[4]).toEqual(vertices[0])
      expect(vertices[3].y).toBeCloseTo(vertices[2].y)
    })

    it('places both ends at an offset typed along a wall the corner stands on', async () => {
      const { store, tool } = await setup([
        openedRoom(),
        makeWall({
          id: 'host',
          thickness_in: 6,
          vertices: [
            { x: -100, y: 83 },
            { x: 300, y: 83 },
          ],
        }),
      ])
      store.select([{ kind: 'wall', id: 'room' }])

      tool.onPointerDown({ x: 120, y: 80 }, NO_MODIFIERS)
      tool.onPointerMove({ x: 125, y: 80 })
      for (const key of ['6', '0', 'Enter']) tool.handleKey(key)

      const { vertices } = store.document?.walls[0] ?? openedRoom()
      expect(vertices[0]).not.toEqual({ x: 120, y: 80 })
      expect(vertices[0].y).toBeCloseTo(80, 9)
      expect(vertices[4]).toEqual(vertices[0])
    })

    it('matches two walls meeting at a corner, where dragging one end brings the other', async () => {
      const { vertices } = openedRoom()
      const { store, tool } = await setupDocument({
        walls: [
          makeWall({ id: 'a', vertices: vertices.slice(0, 3) }),
          makeWall({ id: 'b', vertices: vertices.slice(2) }),
        ],
      })
      store.select([
        { kind: 'wall', id: 'a' },
        { kind: 'wall', id: 'b' },
      ])

      drag(tool, { x: 120, y: 80 }, { x: 118, y: 118 })

      const [a, b] = store.document?.walls ?? []
      expect(a.vertices[0]).not.toEqual({ x: 120, y: 80 })
      expect(b.vertices[2]).toEqual(a.vertices[0])
    })
  })

  it('shows temporary dimension chips during a segment drag and applies a typed exact gap', async () => {
    const walls = [
      makeWall({ id: 'a' }),
      makeWall({
        id: 'b',
        vertices: [
          { x: 0, y: 50 },
          { x: 120, y: 50 },
        ],
        thickness_in: 4,
      }),
    ]
    const { store, tool } = await setup(walls)
    store.select([{ kind: 'wall', id: 'a' }])

    tool.onPointerDown({ x: 60, y: 0.5 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 60, y: 6.5 })

    const chips = tool.preview.value.chips
    expect(chips).toHaveLength(1)
    expect(chips[0]?.side).toBe('right')
    expect(chips[0]?.active).toBe(true)
    // Wall a sits at y=6: its lower face y=7.75 to b's upper face y=48.
    expect(chips[0]?.distanceIn).toBeCloseTo(40.25)

    tool.handleKey('2')
    tool.handleKey('4')
    expect(tool.inputBuffer.value).toBe('24')
    expect(tool.handleKey('Enter')).toBe(true)

    expect(tool.isDragging.value).toBe(false)
    expect(store.document?.walls[0]?.vertices).toEqual([
      { x: 0, y: 22.25 },
      { x: 120, y: 22.25 },
    ])

    store.undo()
    expect(store.document?.walls[0]?.vertices[0]).toEqual({ x: 0, y: 0 })
    expect(store.canUndo).toBe(false)
  })

  describe('the anchor of segment-drag chips (spec S2a)', () => {
    /** Wall a, 3½" with its reference on its left face, dragged down to y = 6 between two 4" walls. */
    async function dragBetween(): Promise<Awaited<ReturnType<typeof setup>>> {
      const flank = (id: string, y: number): Wall =>
        makeWall({
          id,
          thickness_in: 4,
          vertices: [
            { x: 0, y },
            { x: 120, y },
          ],
        })
      const context = await setup([
        makeWall({ id: 'a', reference: 'left' }),
        flank('above', -32),
        flank('below', 52),
      ])
      context.store.select([{ kind: 'wall', id: 'a' }])
      context.tool.onPointerDown({ x: 60, y: 1 }, NO_MODIFIERS)
      context.tool.onPointerMove({ x: 60, y: 7 })
      return context
    }

    function chipOn(tool: UseSelectToolReturn, side: 'left' | 'right') {
      return tool.preview.value.chips.find((chip) => chip.side === side)
    }

    it('cycles the active chip with A, leaving the other on its near face', async () => {
      const { tool } = await dragBetween()
      tool.handleKey('Tab')

      // Body from y = 6 to 9.5, facing face of the wall below at y = 50.
      expect(chipOn(tool, 'right')).toMatchObject({
        distanceIn: 40.5,
        anchor: 'near',
        faceSide: 'right',
      })
      expect(tool.handleKey('a')).toBe(true)
      expect(chipOn(tool, 'right')).toMatchObject({
        distanceIn: 44,
        anchor: 'reference',
        faceSide: null,
      })
      expect(tool.handleKey('A')).toBe(true)
      expect(chipOn(tool, 'right')).toMatchObject({
        distanceIn: 44,
        anchor: 'far',
        faceSide: 'left',
      })
      expect(chipOn(tool, 'left')).toMatchObject({ distanceIn: 36, anchor: 'near' })
    })

    it.each([
      { presses: 0, y: 16.5 },
      { presses: 1, y: 20 },
      { presses: 2, y: 20 },
    ])(
      'solves a typed value for the anchor after $presses presses of A',
      async ({ presses, y }) => {
        const { store, tool } = await dragBetween()
        tool.handleKey('Tab')
        for (let i = 0; i < presses; i++) tool.handleKey('a')

        for (const key of ['3', '0', 'Enter']) tool.handleKey(key)

        expect(store.document?.walls[0].vertices.map((vertex) => vertex.y)).toEqual([y, y])
      },
    )

    it('starts the next drag from the near face again', async () => {
      const { tool } = await dragBetween()
      tool.handleKey('a')
      tool.onPointerUp({ x: 60, y: 7 })

      tool.onPointerDown({ x: 60, y: 7 }, NO_MODIFIERS)
      tool.onPointerMove({ x: 60, y: 12 })

      expect(tool.preview.value.chips.map((chip) => chip.anchor)).toEqual(['near', 'near'])
    })

    it('leaves A alone when no wall faces the segment', async () => {
      const { store, tool } = await setup([makeWall({ id: 'a' })])
      store.select([{ kind: 'wall', id: 'a' }])
      tool.onPointerDown({ x: 60, y: 0 }, NO_MODIFIERS)
      tool.onPointerMove({ x: 60, y: 7 })

      expect(tool.handleKey('a')).toBe(false)
    })
  })

  /**
   * A 20' host (6" centred, faces y = ±3) crossed by a 4" partition at x = 48,
   * and a 3½" wall teed onto the host's lower face at x = 150, running down.
   */
  function teedOnHost(): Wall[] {
    return [
      makeWall({
        id: 'host',
        thickness_in: 6,
        vertices: [
          { x: 0, y: 0 },
          { x: 240, y: 0 },
        ],
      }),
      makeWall({
        id: 'partition',
        thickness_in: 4,
        vertices: [
          { x: 48, y: -60 },
          { x: 48, y: 60 },
        ],
      }),
      makeWall({
        id: 'teed',
        vertices: [
          { x: 150, y: 3 },
          { x: 150, y: 100 },
        ],
      }),
    ]
  }

  it('shows offsets along the host while a vertex standing on it drags, and places it at a typed one', async () => {
    const { store, tool } = await setup(teedOnHost())
    store.select([{ kind: 'wall', id: 'teed' }])

    tool.onPointerDown({ x: 150, y: 3 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 158, y: 3 })

    // The dragged wall's near faces: 148.25 from the partition face at 50, 151.75 from the host end.
    expect(
      tool.preview.value.chips.map((chip) => [chip.side, chip.distanceIn, chip.active]),
    ).toEqual([
      ['left', expect.closeTo(98.25), true],
      ['right', expect.closeTo(88.25), false],
    ])

    tool.handleKey('6')
    tool.handleKey('0')
    expect(tool.handleKey('Enter')).toBe(true)

    expect(tool.isDragging.value).toBe(false)
    expect(store.document?.walls.find((wall) => wall.id === 'teed')?.vertices[0]).toEqual({
      x: 111.75,
      y: 3,
    })
    store.undo()
    expect(store.document?.walls.find((wall) => wall.id === 'teed')?.vertices[0]).toEqual({
      x: 150,
      y: 3,
    })
  })

  it('switches the typed chip with Tab and cycles its anchor with A during a vertex drag', async () => {
    const { store, tool } = await setup(teedOnHost())
    store.select([{ kind: 'wall', id: 'teed' }])

    tool.onPointerDown({ x: 150, y: 3 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 158, y: 3 })
    expect(tool.handleKey('Tab')).toBe(true)
    expect(tool.handleKey('a')).toBe(true)

    const right = tool.preview.value.chips.find((chip) => chip.side === 'right')
    expect(right?.active).toBe(true)
    expect(right?.anchor).toBe('reference')
    expect(right?.distanceIn).toBeCloseTo(90)

    tool.handleKey('3')
    tool.handleKey('0')
    tool.handleKey('Enter')
    expect(store.document?.walls.find((wall) => wall.id === 'teed')?.vertices[0]).toEqual({
      x: 210,
      y: 3,
    })
  })

  describe('dragging a vertex along the wall it stands on, with angle snap on (specs S2a/S3)', () => {
    const TEE: Joint = {
      id: 'tee',
      kind: 'tee',
      end: { wall_id: 'teed', end: 'start' },
      host: { wall_id: 'host', segment_index: 0 },
    }

    async function pressTeedEnd(): Promise<Awaited<ReturnType<typeof setupDocument>>> {
      const context = await setupDocument({ walls: teedOnHost(), joints: [TEE] })
      context.store.select([{ kind: 'wall', id: 'teed' }])
      context.tool.onPointerDown({ x: 150, y: 3 }, NO_MODIFIERS)
      return context
    }

    function teedStart(store: ReturnType<typeof useEditorStore>): Point | undefined {
      return store.document?.walls.find((wall) => wall.id === 'teed')?.vertices[0]
    }

    it('keeps the vertex on the host with its chips all the way along, wobble included', async () => {
      const { store, tool } = await pressTeedEnd()

      for (const cursor of [
        { x: 160, y: 4 },
        { x: 190, y: 1 },
        { x: 210, y: 6 },
        { x: 230, y: 3 },
        { x: 120, y: 7 },
        { x: 80, y: 2 },
      ]) {
        tool.onPointerMove(cursor)
        expect(teedStart(store)?.y).toBeCloseTo(3, 9)
        expect(tool.preview.value.chips.map((chip) => chip.side)).toEqual(['left', 'right'])
      }
    })

    it('moves it to where an allowed direction of its wall crosses the host', async () => {
      const { store, tool } = await pressTeedEnd()

      tool.onPointerMove({ x: 110, y: 4 })
      expect(teedStart(store)).toEqual({ x: 150, y: 3 })
      tool.onPointerMove({ x: 90, y: 4 })
      tool.onPointerUp({ x: 90, y: 4 })

      // 45° from the other end at (150, 100), still on the host's face once dropped.
      expect(teedStart(store)?.x).toBeCloseTo(53, 9)
      expect(teedStart(store)?.y).toBeCloseTo(3, 9)
      expect(store.wallNetwork.unsatisfiedJointIds).toEqual([])
    })

    it('takes a typed offset after a long drag', async () => {
      const { store, tool } = await pressTeedEnd()

      tool.onPointerMove({ x: 215, y: 5 })
      for (const key of ['6', '0', 'Enter']) tool.handleKey(key)

      expect(teedStart(store)?.x).toBeCloseTo(111.75, 9)
      expect(teedStart(store)?.y).toBeCloseTo(3, 9)
    })

    it('lets go of the host when dragged clearly away, and stays where it was dropped', async () => {
      const { store, tool } = await pressTeedEnd()

      tool.onPointerMove({ x: 152, y: 20 })
      expect(tool.preview.value.chips).toEqual([])
      tool.onPointerUp({ x: 152, y: 20 })

      expect(teedStart(store)).toEqual({ x: 150, y: 20 })
    })

    function dragHost(
      store: ReturnType<typeof useEditorStore>,
      tool: UseSelectToolReturn,
      to: Point,
    ): void {
      store.select([{ kind: 'wall', id: 'host' }])
      tool.onPointerDown({ x: 200, y: 0 }, NO_MODIFIERS)
      tool.onPointerMove(to)
      tool.onPointerUp(to)
    }

    it('is no longer moved by the host once dragged away, until undo attaches it again', async () => {
      const { store, tool } = await pressTeedEnd()
      tool.onPointerMove({ x: 152, y: 12 })
      tool.onPointerMove({ x: 152, y: 40 })
      tool.onPointerUp({ x: 152, y: 40 })
      expect(store.document?.joints).toEqual([])

      dragHost(store, tool, { x: 200, y: -20 })
      expect(store.document?.walls[0].vertices[0].y).toBeCloseTo(-20)
      expect(teedStart(store)).toEqual({ x: 150, y: 40 })

      store.undo()
      store.undo()
      expect(store.document?.walls).toEqual(teedOnHost())
      expect(store.document?.joints).toEqual([TEE])
      expect(store.canUndo).toBe(false)
      store.redo()
      expect(store.document?.joints).toEqual([])
      store.undo()
      dragHost(store, tool, { x: 200, y: -20 })
      expect(teedStart(store)?.y).toBeCloseTo(-17)
    })

    it('stays attached when it leaves the host and is brought back in one drag', async () => {
      const { store, tool } = await pressTeedEnd()
      tool.onPointerMove({ x: 152, y: 40 })
      tool.onPointerMove({ x: 151, y: 4 })
      tool.onPointerUp({ x: 151, y: 4 })

      expect(store.document?.joints).toEqual([TEE])
      dragHost(store, tool, { x: 200, y: -20 })
      expect(teedStart(store)?.y).toBeCloseTo(-17)
    })

    it('lets go past the end of the host', async () => {
      const { store, tool } = await pressTeedEnd()

      tool.onPointerMove({ x: 250, y: 3 })

      expect(teedStart(store)?.y).not.toBeCloseTo(3)
      expect(tool.preview.value.chips).toEqual([])
    })

    it('follows the cursor freely while Alt is held', async () => {
      const { store, tool } = await pressTeedEnd()

      tool.setAlt(true)
      tool.onPointerMove({ x: 171, y: 5 })

      expect(teedStart(store)).toEqual({ x: 171, y: 5 })
    })
  })

  it('shows no host offsets while a vertex drags off any wall', async () => {
    const { store, tool } = await setup(teedOnHost())
    store.select([{ kind: 'wall', id: 'teed' }])

    tool.onPointerDown({ x: 150, y: 100 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 150, y: 110 })

    expect(tool.preview.value.chips).toEqual([])
    expect(tool.handleKey('6')).toBe(false)
  })

  it('translates every wall of a multi-selection on body drag, one undo step', async () => {
    const walls = [
      makeWall({ id: 'a' }),
      makeWall({
        id: 'b',
        vertices: [
          { x: 0, y: 100 },
          { x: 120, y: 100 },
        ],
      }),
    ]
    const { store, tool } = await setup(walls)
    store.select([
      { kind: 'wall', id: 'a' },
      { kind: 'wall', id: 'b' },
    ])

    tool.onPointerDown({ x: 60, y: 0.5 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 70, y: 30.5 })
    tool.onPointerUp({ x: 70, y: 30.5 })

    expect(store.document?.walls[0]?.vertices[0]).toEqual({ x: 10, y: 30 })
    expect(store.document?.walls[1]?.vertices[0]).toEqual({ x: 10, y: 130 })

    store.undo()
    expect(store.document?.walls[0]?.vertices[0]).toEqual({ x: 0, y: 0 })
    expect(store.document?.walls[1]?.vertices[0]).toEqual({ x: 0, y: 100 })
    expect(store.canUndo).toBe(false)
  })

  describe('moving several joined walls together (spec S3)', () => {
    const wallFrom = (id: string, a: Point, b: Point, overrides: Partial<Wall> = {}): Wall =>
      makeWall({ id, vertices: [a, b], ...overrides })
    /** A thick host, a wall sharing its top corner, and two partitions standing on the host. */
    const scene = (order: readonly string[]): Partial<PlanDocument> => {
      const walls = [
        wallFrom('host', { x: 0, y: 0 }, { x: 0, y: 200 }, { thickness_in: 12 }),
        wallFrom('top', { x: 0, y: 0 }, { x: 150, y: 0 }),
        wallFrom('partition', { x: 6, y: 100 }, { x: 120, y: 100 }),
        wallFrom('outsider', { x: 6, y: 150 }, { x: 120, y: 150 }),
      ]
      const tee = (id: string): Joint => ({
        id: `tee:${id}:start>host#0`,
        kind: 'tee',
        end: { wall_id: id, end: 'start' },
        host: { wall_id: 'host', segment_index: 0 },
      })
      return {
        walls: [...order, 'outsider'].flatMap((id) => walls.filter((wall) => wall.id === id)),
        joints: [
          {
            id: 'corner:host:start|top:start',
            kind: 'corner',
            ends: [
              { wall_id: 'host', end: 'start' },
              { wall_id: 'top', end: 'start' },
            ],
            rule: 'miter',
          },
          tee('partition'),
          tee('outsider'),
        ],
      }
    }
    const ORDERS = [
      ['host', 'top', 'partition'],
      ['host', 'partition', 'top'],
      ['top', 'host', 'partition'],
      ['top', 'partition', 'host'],
      ['partition', 'host', 'top'],
      ['partition', 'top', 'host'],
    ].map((order) => [order.join(', '), order] as const)

    function expectMoved(
      after: PlanDocument | null,
      before: PlanDocument | null,
      ids: readonly string[],
      delta: Point,
    ): void {
      const walls = (before?.walls ?? []).filter((wall) => ids.includes(wall.id))
      expect(walls).toHaveLength(ids.length)
      for (const wall of walls) {
        const moved = after?.walls.find((candidate) => candidate.id === wall.id)
        expect(moved?.vertices).toEqual(
          wall.vertices.map(({ x, y }) => ({ x: x + delta.x, y: y + delta.y })),
        )
      }
    }

    it.each(ORDERS)('drags each by the same distance, updated %s', async (_name, order) => {
      const { store, tool } = await setupDocument(scene(order))
      const before = store.document
      store.select(order.map((id) => ({ kind: 'wall', id })))

      tool.onPointerDown({ x: 60, y: 100.5 }, NO_MODIFIERS)
      tool.onPointerMove({ x: -200, y: 340.5 })
      tool.onPointerMove({ x: 100, y: 160.5 })
      tool.onPointerUp({ x: 100, y: 160.5 })

      expectMoved(store.document, before, order, { x: 40, y: 60 })
      // The wall left out keeps to the host's surface, and its place along it.
      const outsider = store.document?.walls.find((wall) => wall.id === 'outsider')
      expect(outsider?.vertices).toEqual([
        { x: 46, y: 150 },
        { x: 120, y: 150 },
      ])
      expect(store.document?.joints).toEqual(before?.joints)

      store.undo()
      expect(store.document).toEqual(before)
      expect(store.canUndo).toBe(false)
    })

    it.each(ORDERS)('nudges each by the same distance, updated %s', async (_name, order) => {
      const { store, tool } = await setupDocument(scene(order))
      const before = store.document
      store.select(order.map((id) => ({ kind: 'wall', id })))

      tool.nudge(1, 1, true)

      expectMoved(store.document, before, order, { x: 12, y: 12 })
      expect(store.document?.joints).toEqual(before?.joints)
      store.undo()
      expect(store.document).toEqual(before)
    })

    it('leaves everything where it was when the drag is cancelled', async () => {
      const { store, tool } = await setupDocument(scene(['partition', 'top', 'host']))
      const before = store.document
      store.select(['partition', 'top', 'host'].map((id) => ({ kind: 'wall', id })))

      tool.onPointerDown({ x: 60, y: 100.5 }, NO_MODIFIERS)
      tool.onPointerMove({ x: 100, y: 160.5 })
      tool.handleKey('Escape')

      expect(store.document).toEqual(before)
    })
  })

  describe('drags whose route does not matter (spec S3)', () => {
    /** A 100" room whose right wall has a bend, and a partition with a wired device on its top wall. */
    async function setupRoom(): Promise<Awaited<ReturnType<typeof setupDocument>>> {
      const wallFrom = (id: string, ...vertices: Point[]): Wall => makeWall({ id, vertices })
      const walls = [
        wallFrom('top', { x: 0, y: 0 }, { x: 100, y: 0 }),
        wallFrom('right', { x: 100, y: 0 }, { x: 140, y: 40 }, { x: 140, y: 100 }),
        wallFrom('bottom', { x: 140, y: 100 }, { x: 0, y: 100 }),
        wallFrom('left', { x: 0, y: 100 }, { x: 0, y: 0 }),
        wallFrom('partition', { x: 40, y: 1.75 }, { x: 40, y: 60 }),
      ]
      return setupDocument(
        adoptRelations(
          makeDocument({
            walls,
            devices: [
              makeDevice({
                id: 'a',
                position: null,
                attachment: { wall_id: 'partition', segment_index: 0, t: 20, side: 'left' },
              }),
              makeDevice({ id: 'b', attachment: null, position: { x: 300, y: 50 } }),
            ],
            circuits: [makeCircuit()],
            wires: [
              makeWire({
                from_device_id: 'a',
                to_device_id: 'b',
                control_points: [{ x: 173, y: 11 }],
              }),
            ],
          }),
          walls.map((wall) => wall.id),
        ).document,
      )
    }

    const VIA: Point[] = [
      { x: 3, y: 36 },
      { x: 28, y: -33 },
      { x: -30, y: 21 },
    ]
    const DRAGS: [string, string[], Point][] = [
      ['a wall', ['bottom', 'right'], { x: 140, y: 80 }],
      ['a segment', ['right'], { x: 120, y: 20 }],
      ['a vertex', ['right'], { x: 100, y: 0 }],
    ]

    async function dragThrough(
      selected: readonly string[],
      from: Point,
      deltas: readonly Point[],
    ): Promise<Awaited<ReturnType<typeof setupDocument>> & { before: PlanDocument | null }> {
      setActivePinia(createPinia())
      snapSettings = { ...snapSettings, angle: ref(false) }
      const { store, tool } = await setupRoom()
      const before = store.document
      store.select(selected.map((id) => ({ kind: 'wall', id })))
      tool.onPointerDown(from, NO_MODIFIERS)
      for (const { x, y } of deltas) tool.onPointerMove({ x: from.x + x, y: from.y + y })
      return { store, tool, before }
    }

    it.each(DRAGS)('ends in the same place by any route, dragging %s', async (_name, ids, from) => {
      const end = { x: 12, y: -17 }
      const straight = await dragThrough(ids, from, [end])
      straight.tool.onPointerUp(from)
      const around = await dragThrough(ids, from, [...VIA, end])
      around.tool.onPointerUp(from)

      const partition = (document: PlanDocument | null): Wall | undefined =>
        document?.walls.find((wall) => wall.id === 'partition')
      expect(partition(straight.store.document)).not.toEqual(partition(straight.before))
      expect(around.store.document).toEqual(straight.store.document)

      const moved = around.store.document
      around.store.undo()
      expect(around.store.document).toEqual(around.before)
      around.store.redo()
      expect(around.store.document).toEqual(moved)
    })

    it.each(DRAGS)('changes nothing going out and back, dragging %s', async (_name, ids, from) => {
      const { store, tool, before } = await dragThrough(ids, from, [...VIA, { x: 0, y: 0 }])
      expect(store.document).toEqual(before)
      tool.onPointerUp(from)

      expect(store.document).toEqual(before)
    })

    it('puts everything back when Esc cancels after a detour', async () => {
      const { store, tool, before } = await dragThrough(['right'], { x: 100, y: 0 }, VIA)
      expect(store.document).not.toEqual(before)

      tool.handleKey('Escape')

      expect(store.document).toEqual(before)
      expect(store.canUndo).toBe(false)
    })
  })

  it('refuses a body drag when any selected wall has a locked segment', async () => {
    const walls = [
      makeWall({ id: 'a' }),
      makeWall({
        id: 'b',
        vertices: [
          { x: 0, y: 100 },
          { x: 120, y: 100 },
        ],
        locked_segments: [0],
      }),
    ]
    const { store, tool } = await setup(walls)
    store.select([
      { kind: 'wall', id: 'a' },
      { kind: 'wall', id: 'b' },
    ])

    tool.onPointerDown({ x: 60, y: 0.5 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 70, y: 30.5 })

    expect(tool.isDragging.value).toBe(false)
    expect(tool.preview.value.lockFlash?.wallId).toBe('b')
    expect(store.document?.walls[0]?.vertices[0]).toEqual({ x: 0, y: 0 })
  })

  it('selects an opening over its wall body on click', async () => {
    const { store, tool } = await setupDocument({
      walls: [makeWall()],
      openings: [makeOpening({ id: 'o1' })],
    })

    click(tool, 60, 0.5)
    expect(store.selectedOpeningIds).toEqual(new Set(['o1']))
    expect(store.selectedWallIds.size).toBe(0)

    // Outside the opening span the wall body still wins.
    click(tool, 10, 0.5)
    expect(store.selectedWallIds).toEqual(new Set(['wall-1']))
    expect(store.selectedOpeningIds.size).toBe(0)
  })

  it('slides an opening along its wall, clamped within the segment, one undo step', async () => {
    const { store, tool } = await setupDocument({
      walls: [makeWall()],
      openings: [makeOpening({ id: 'o1', t: 60, width_in: 32 })],
    })

    tool.onPointerDown({ x: 60, y: 0.5 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 100, y: 0.5 })
    expect(store.document?.openings[0]?.t).toBe(100)

    tool.onPointerMove({ x: 119, y: 0.5 })
    expect(store.document?.openings[0]?.t).toBe(104)
    tool.onPointerUp({ x: 119, y: 0.5 })

    store.undo()
    expect(store.document?.openings[0]?.t).toBe(60)
    expect(store.canUndo).toBe(false)
  })

  it('reassigns the opening to another segment when sliding across a corner', async () => {
    const wall = makeWall({
      vertices: [
        { x: 0, y: 0 },
        { x: 120, y: 0 },
        { x: 120, y: 120 },
      ],
    })
    const { store, tool } = await setupDocument({
      walls: [wall],
      openings: [makeOpening({ id: 'o1', t: 60, width_in: 32 })],
    })

    tool.onPointerDown({ x: 60, y: 0.5 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 118, y: 60 })
    tool.onPointerUp({ x: 118, y: 60 })

    expect(store.document?.openings[0]?.segment_index).toBe(1)
    expect(store.document?.openings[0]?.t).toBe(60)
  })

  it('drags a dimension perpendicular to itself, adjusting its signed offset', async () => {
    const { store, tool } = await setupDocument({
      dimensions: [makeDimension({ id: 'd1', offset_in: 12 })],
    })

    tool.onPointerDown({ x: 60, y: -12 }, NO_MODIFIERS)
    expect(store.selectedDimensionIds).toEqual(new Set(['d1']))

    tool.onPointerMove({ x: 60, y: -30 })
    expect(store.document?.dimensions[0]?.offset_in).toBe(30)

    tool.onPointerMove({ x: 60, y: 10 })
    expect(store.document?.dimensions[0]?.offset_in).toBe(-10)
    tool.onPointerUp({ x: 60, y: 10 })

    store.undo()
    expect(store.document?.dimensions[0]?.offset_in).toBe(12)
    expect(store.canUndo).toBe(false)
  })

  it('drags an end of the selected dimension onto a wall vertex and anchors it there (spec S8)', async () => {
    snapSettings.walls.value = true
    const { store, tool } = await setupDocument({
      walls: [makeWall()],
      dimensions: [makeDimension({ id: 'd1', p1: { x: 0, y: 200 }, p2: { x: 60, y: 200 } })],
    })
    store.select([{ kind: 'dimension', id: 'd1' }])
    expect(tool.preview.value.dimensionHandles).toEqual([
      { dimensionId: 'd1', end: 1, point: { x: 0, y: 200 }, anchored: false },
      { dimensionId: 'd1', end: 2, point: { x: 60, y: 200 }, anchored: false },
    ])

    tool.onPointerDown({ x: 60, y: 201 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 90, y: 100 })
    tool.onPointerMove({ x: 119.5, y: 0.2 })
    tool.onPointerUp({ x: 119.5, y: 0.2 })

    expect(store.document?.dimensions[0]).toMatchObject({
      p1: { x: 0, y: 200 },
      p2: { x: 120, y: 0 },
      anchor1: null,
      anchor2: { kind: 'vertex', wall_id: 'wall-1', vertex_index: 1 },
    })
    store.undo()
    expect(store.document?.dimensions[0]).toMatchObject({ p2: { x: 60, y: 200 }, anchor2: null })
    expect(store.canUndo).toBe(false)
  })

  it('drags an end onto the outer corner of a bend and anchors it there (spec S8)', async () => {
    snapSettings.walls.value = true
    const { store, tool } = await setupDocument({
      walls: [
        makeWall({
          thickness_in: 4,
          vertices: [
            { x: 0, y: 0 },
            { x: 120, y: 0 },
            { x: 120, y: 90 },
          ],
        }),
      ],
      dimensions: [makeDimension({ id: 'd1', p1: { x: 0, y: 200 }, p2: { x: 60, y: 200 } })],
    })
    store.select([{ kind: 'dimension', id: 'd1' }])

    tool.onPointerDown({ x: 60, y: 201 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 90, y: 100 })
    tool.onPointerMove({ x: 122.3, y: -2.2 })
    tool.onPointerUp({ x: 122.3, y: -2.2 })

    expect(store.document?.dimensions[0]).toMatchObject({
      p2: { x: 122, y: -2 },
      anchor2: { kind: 'face_corner', wall_id: 'wall-1', vertex_index: 1, side: 'left' },
    })
  })

  it('frees an anchored dimension end dragged off every wall', async () => {
    snapSettings.walls.value = true
    const { store, tool } = await setupDocument({
      walls: [makeWall()],
      dimensions: [
        makeDimension({
          id: 'd1',
          p1: { x: 0, y: 200 },
          anchor2: { kind: 'vertex', wall_id: 'wall-1', vertex_index: 1 },
        }),
      ],
    })
    store.select([{ kind: 'dimension', id: 'd1' }])

    tool.onPointerDown({ x: 120, y: 1 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 150, y: 120 })
    tool.onPointerUp({ x: 150, y: 120 })

    expect(store.document?.dimensions[0]).toMatchObject({
      p2: { x: 150, y: 120 },
      anchor2: null,
    })
  })

  it('moves only the free ends of a nudged dimension: anchored ends stay with their wall', async () => {
    const { store, tool } = await setupDocument({
      walls: [makeWall()],
      dimensions: [
        makeDimension({
          id: 'd1',
          p1: { x: 0, y: 200 },
          anchor2: { kind: 'vertex', wall_id: 'wall-1', vertex_index: 1 },
        }),
      ],
    })
    store.select([{ kind: 'dimension', id: 'd1' }])

    tool.nudge(1, 0, false)

    expect(store.resolvedDimensions[0]).toMatchObject({
      p1: { x: 1, y: 200 },
      p2: { x: 120, y: 0 },
      anchor2: { kind: 'vertex', wall_id: 'wall-1', vertex_index: 1 },
    })
  })

  it('translates stairs on body drag as a single undo step', async () => {
    const { store, tool } = await setupDocument({
      stairs: [makeStairs({ id: 's1', origin: { x: 200, y: 200 } })],
    })

    tool.onPointerDown({ x: 220, y: 220 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 250, y: 260 })
    tool.onPointerUp({ x: 250, y: 260 })

    expect(store.document?.stairs[0]?.origin).toEqual({ x: 230, y: 240 })
    store.undo()
    expect(store.document?.stairs[0]?.origin).toEqual({ x: 200, y: 200 })
    expect(store.canUndo).toBe(false)
  })

  it('selects and drags a label by its text box', async () => {
    const { store, tool } = await setupDocument({
      labels: [makeLabel({ id: 'l1', position: { x: 300, y: 300 } })],
    })

    tool.onPointerDown({ x: 305, y: 298 }, NO_MODIFIERS)
    expect(store.isSelected({ kind: 'label', id: 'l1' })).toBe(true)

    tool.onPointerMove({ x: 315, y: 310 })
    tool.onPointerUp({ x: 315, y: 310 })
    expect(store.document?.labels[0]?.position).toEqual({ x: 310, y: 312 })
  })

  it('includes openings, stairs, labels and dimensions in a rubber band', async () => {
    const { store, tool } = await setupDocument({
      walls: [makeWall()],
      openings: [makeOpening({ id: 'o1' })],
      stairs: [makeStairs({ id: 's1', origin: { x: 0, y: 200 } })],
      labels: [makeLabel({ id: 'l1', position: { x: 50, y: 300 } })],
      dimensions: [makeDimension({ id: 'd1', p1: { x: 0, y: 350 }, p2: { x: 120, y: 350 } })],
    })

    tool.onPointerDown({ x: -20, y: -60 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 400, y: 400 })
    tool.onPointerUp({ x: 400, y: 400 })

    expect(store.selection.size).toBe(5)
    expect(store.selectedOpeningIds).toEqual(new Set(['o1']))
    expect(store.selectedStairsIds).toEqual(new Set(['s1']))
    expect(store.selectedLabelIds).toEqual(new Set(['l1']))
    expect(store.selectedDimensionIds).toEqual(new Set(['d1']))
  })

  it('nudges stairs, labels and dimensions along with walls', async () => {
    const { store, tool } = await setupDocument({
      stairs: [makeStairs({ id: 's1', origin: { x: 200, y: 200 } })],
      labels: [makeLabel({ id: 'l1', position: { x: 300, y: 300 } })],
      dimensions: [makeDimension({ id: 'd1' })],
    })
    store.select([
      { kind: 'stairs', id: 's1' },
      { kind: 'label', id: 'l1' },
      { kind: 'dimension', id: 'd1' },
    ])

    expect(tool.nudge(1, 0, false)).toBe(true)
    expect(store.document?.stairs[0]?.origin).toEqual({ x: 201, y: 200 })
    expect(store.document?.labels[0]?.position).toEqual({ x: 301, y: 300 })
    expect(store.document?.dimensions[0]?.p1).toEqual({ x: 1, y: 0 })
    expect(store.document?.dimensions[0]?.p2).toEqual({ x: 121, y: 0 })

    store.undo()
    expect(store.document?.stairs[0]?.origin).toEqual({ x: 200, y: 200 })
    expect(store.canUndo).toBe(false)
  })

  /** A free horizontal guide 50" below the wall, crossing the whole plan (spec S9). */
  const GUIDE: Guide = { id: 'g1', kind: 'free', origin: { x: 0, y: 50 }, angle_deg: 0 }

  it('selects a guide only where nothing else was clicked, and deletes it (spec S9)', async () => {
    const { store, tool } = await setupDocument({ walls: [makeWall({ id: 'a' })], guides: [GUIDE] })

    // The guide crosses the plan, so over the wall the wall still wins.
    click(tool, 60, 0.5)
    expect(store.selectedWallIds).toEqual(new Set(['a']))

    // 1" off the guide line; at 2 px/in the 6 px click radius is 3".
    click(tool, 60, 51)
    expect([...store.selection.values()]).toEqual([{ kind: 'guide', id: 'g1' }])

    // 10" off it: out of reach, so the click clears the selection instead.
    click(tool, 60, 60)
    expect(store.selection.size).toBe(0)

    click(tool, 60, 51)
    store.deleteSelection()
    expect(store.document?.guides).toEqual([])
    expect(store.selection.size).toBe(0)

    store.undo()
    expect(store.document?.guides).toEqual([GUIDE])
  })

  const IMAGE_SIZE: ImageSize = { width: 200, height: 200 }
  const underlayRef = { kind: 'underlay', id: UNDERLAY_ELEMENT_ID } as const

  it('selects the underlay only where nothing else sits, at lowest hit priority', async () => {
    const { store, tool } = await setupDocument(
      { walls: [makeWall({ id: 'a' })], underlay: makeUnderlay() },
      IMAGE_SIZE,
    )

    // Over both the wall and the underlay: the wall wins (underlay is lowest).
    click(tool, 60, 0.5)
    expect(store.selectedWallIds).toEqual(new Set(['a']))
    expect(store.isSelected(underlayRef)).toBe(false)

    // Over the underlay only.
    click(tool, 150, 150)
    expect(store.isSelected(underlayRef)).toBe(true)
  })

  it('does not hit the underlay when it is locked or hidden', async () => {
    const locked = await setupDocument({ underlay: makeUnderlay({ locked: true }) }, IMAGE_SIZE)
    click(locked.tool, 150, 150)
    expect(locked.store.isSelected(underlayRef)).toBe(false)

    const hidden = await setupDocument({ underlay: makeUnderlay({ visible: false }) }, IMAGE_SIZE)
    click(hidden.tool, 150, 150)
    expect(hidden.store.isSelected(underlayRef)).toBe(false)
  })

  it('translates an unlocked underlay by a body drag as a single undo step', async () => {
    const { store, tool } = await setupDocument({ underlay: makeUnderlay() }, IMAGE_SIZE)

    tool.onPointerDown({ x: 150, y: 150 }, NO_MODIFIERS)
    expect(store.isSelected(underlayRef)).toBe(true)
    tool.onPointerMove({ x: 170, y: 160 })
    tool.onPointerUp({ x: 170, y: 160 })
    expect(store.document?.underlay?.transform.origin).toEqual({ x: 20, y: 10 })

    store.undo()
    expect(store.document?.underlay?.transform.origin).toEqual({ x: 0, y: 0 })
    expect(store.canUndo).toBe(false)
  })

  it('shows the rotation handle only while the unlocked underlay is selected', async () => {
    const { store, tool } = await setupDocument({ underlay: makeUnderlay() }, IMAGE_SIZE)
    expect(tool.preview.value.underlayRotationHandle).toBeNull()

    click(tool, 150, 150)
    // 24 screen px at 2 px/in = 12" above the top-centre of the 200x200 image.
    const handle = tool.preview.value.underlayRotationHandle
    expect(handle?.anchor.x).toBeCloseTo(100, 9)
    expect(handle?.anchor.y).toBeCloseTo(0, 9)
    expect(handle?.point.x).toBeCloseTo(100, 9)
    expect(handle?.point.y).toBeCloseTo(-12, 9)

    store.mutate({ type: 'setUnderlay', underlay: makeUnderlay({ locked: true }) })
    expect(tool.preview.value.underlayRotationHandle).toBeNull()
  })

  it('rotates the underlay about its centre by dragging the handle, as one undo step', async () => {
    const { store, tool } = await setupDocument({ underlay: makeUnderlay() }, IMAGE_SIZE)
    click(tool, 150, 150)

    // Grab the handle at (100, -12) and drag due east of the centre: +90°.
    tool.onPointerDown({ x: 100, y: -12 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 250, y: 100 })
    tool.onPointerUp({ x: 250, y: 100 })

    const transform = store.document?.underlay?.transform
    expect(transform?.rotation_deg).toBe(90)
    // The image centre stayed fixed while rotating.
    const centre = transform ? underlayToWorld(transform, { x: 100, y: 100 }) : null
    expect(centre?.x).toBeCloseTo(100, 6)
    expect(centre?.y).toBeCloseTo(100, 6)

    store.undo()
    expect(store.document?.underlay?.transform.rotation_deg).toBe(0)
    expect(store.canUndo).toBe(false)
  })

  it('snaps handle rotation to 15° while angle snap is on and Escape cancels it', async () => {
    const { store, tool } = await setupDocument({ underlay: makeUnderlay() }, IMAGE_SIZE)
    click(tool, 150, 150)

    // Drag the handle to 50° clockwise of its grab angle: snaps to 45.
    const rad = ((-90 + 50) * Math.PI) / 180
    const target = { x: 100 + 150 * Math.cos(rad), y: 100 + 150 * Math.sin(rad) }
    tool.onPointerDown({ x: 100, y: -12 }, NO_MODIFIERS)
    tool.onPointerMove(target)
    expect(store.document?.underlay?.transform.rotation_deg).toBe(45)

    tool.handleKey('Escape')
    expect(store.document?.underlay?.transform.rotation_deg).toBe(0)
    expect(store.document?.underlay?.transform.origin).toEqual({ x: 0, y: 0 })
    expect(store.canUndo).toBe(false)
  })

  it('rotates the underlay freely when angle snapping is off', async () => {
    snapSettings.angle.value = false
    const { store, tool } = await setupDocument({ underlay: makeUnderlay() }, IMAGE_SIZE)
    click(tool, 150, 150)

    const rad = ((-90 + 50) * Math.PI) / 180
    tool.onPointerDown({ x: 100, y: -12 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 100 + 150 * Math.cos(rad), y: 100 + 150 * Math.sin(rad) })
    tool.onPointerUp({ x: 100 + 150 * Math.cos(rad), y: 100 + 150 * Math.sin(rad) })

    expect(store.document?.underlay?.transform.rotation_deg).toBeCloseTo(50, 6)
  })

  it('slides an attached device along its wall and flips side across the wall', async () => {
    const wall = makeWall({ id: 'w' })
    const device = makeDevice({
      id: 'd1',
      attachment: { wall_id: 'w', segment_index: 0, t: 60, side: 'left' },
    })
    const { store, tool } = await setupDocument({ walls: [wall], devices: [device] })

    tool.onPointerDown({ x: 60, y: -4 }, NO_MODIFIERS)
    expect(store.selectedDeviceIds).toEqual(new Set(['d1']))
    tool.onPointerMove({ x: 90, y: 4 })
    tool.onPointerUp({ x: 90, y: 4 })

    const updated = store.document?.devices[0]
    expect(updated?.attachment?.t).toBeCloseTo(90, 6)
    expect(updated?.attachment?.side).toBe('right')

    store.undo()
    expect(store.document?.devices[0]?.attachment).toEqual({
      wall_id: 'w',
      segment_index: 0,
      t: 60,
      side: 'left',
    })
  })

  it('carries a sliding device across a corner into the next segment', async () => {
    const wall = makeWall({
      id: 'w',
      vertices: [
        { x: 0, y: 0 },
        { x: 120, y: 0 },
        { x: 120, y: 120 },
      ],
    })
    const device = makeDevice({
      id: 'd1',
      attachment: { wall_id: 'w', segment_index: 0, t: 60, side: 'left' },
    })
    const { store, tool } = await setupDocument({ walls: [wall], devices: [device] })

    tool.onPointerDown({ x: 60, y: -4 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 116, y: 60 })
    tool.onPointerUp({ x: 116, y: 60 })

    expect(store.document?.devices[0]?.attachment?.segment_index).toBe(1)
    expect(store.document?.devices[0]?.attachment?.t).toBeCloseTo(60, 6)
  })

  it('shows temporary dimensions while sliding an attached device (spec S2a)', async () => {
    const wall = makeWall({ id: 'w' })
    const device = makeDevice({
      id: 'd1',
      attachment: { wall_id: 'w', segment_index: 0, t: 60, side: 'left' },
    })
    const { tool } = await setupDocument({ walls: [wall], devices: [device] })

    tool.onPointerDown({ x: 60, y: -4 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 90, y: -4 })

    const chips = tool.preview.value.chips
    expect(chips).toHaveLength(2)
    expect(chips.find((chip) => chip.side === 'left')?.distanceIn).toBeCloseTo(90, 6)
    expect(chips.find((chip) => chip.side === 'right')?.distanceIn).toBeCloseTo(30, 6)
  })

  it('body-drags positioned devices but leaves attached ones on their wall', async () => {
    const wall = makeWall({ id: 'w' })
    const attached = makeDevice({
      id: 'd1',
      attachment: { wall_id: 'w', segment_index: 0, t: 60, side: 'left' },
    })
    const free = makeDevice({
      id: 'd2',
      type: 'ceiling_light',
      attachment: null,
      position: { x: 200, y: 200 },
    })
    const { store, tool } = await setupDocument({ walls: [wall], devices: [attached, free] })
    store.select([
      { kind: 'device', id: 'd1' },
      { kind: 'device', id: 'd2' },
    ])

    tool.onPointerDown({ x: 200, y: 200 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 220, y: 210 })
    tool.onPointerUp({ x: 220, y: 210 })

    expect(store.document?.devices.find((d) => d.id === 'd2')?.position).toEqual({ x: 220, y: 210 })
    expect(store.document?.devices.find((d) => d.id === 'd1')?.attachment?.t).toBe(60)
  })

  async function wireDocument() {
    const from = makeDevice({ id: 'a', attachment: null, position: { x: 0, y: 0 } })
    const to = makeDevice({ id: 'b', attachment: null, position: { x: 120, y: 0 } })
    const wire = makeWire({
      id: 'wire-1',
      circuit_id: 'c',
      from_device_id: 'a',
      to_device_id: 'b',
      control_points: [
        { x: 40, y: -18 },
        { x: 80, y: -18 },
      ],
    })
    return setupDocument({
      circuits: [makeCircuit({ id: 'c' })],
      devices: [from, to],
      wires: [wire],
    })
  }

  it('selects a wire by clicking near its Bézier curve (spec W2)', async () => {
    const { store, tool } = await wireDocument()
    // Curve peak sits near (60, -13.5); click within the hit radius.
    click(tool, 60, -13)
    expect(store.isSelected({ kind: 'wire', id: 'wire-1' })).toBe(true)
  })

  it('drags a control-point handle of the selected wire, transactioned (spec W2)', async () => {
    const { store, tool } = await wireDocument()
    store.select([{ kind: 'wire', id: 'wire-1' }])

    tool.onPointerDown({ x: 40, y: -18 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 40, y: -60 })
    tool.onPointerUp({ x: 40, y: -60 })

    expect(store.document?.wires[0]?.control_points[0]).toEqual({ x: 40, y: -60 })
    // Second handle untouched.
    expect(store.document?.wires[0]?.control_points[1]).toEqual({ x: 80, y: -18 })

    store.undo()
    expect(store.document?.wires[0]?.control_points[0]).toEqual({ x: 40, y: -18 })
  })

  it('drags the whole wire, translating its control points (spec W2)', async () => {
    const { store, tool } = await wireDocument()

    tool.onPointerDown({ x: 60, y: -13 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 60, y: -33 })
    tool.onPointerUp({ x: 60, y: -33 })

    expect(store.document?.wires[0]?.control_points).toEqual([
      { x: 40, y: -38 },
      { x: 80, y: -38 },
    ])
  })

  it('swings a wire about its fixed end when a device on it is dragged, one undo step (spec W3)', async () => {
    const { store, tool } = await wireDocument()

    // Device 'b' goes from (120, 0) to (0, 120): a quarter turn about 'a'.
    tool.onPointerDown({ x: 120, y: 0 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 60, y: 90 })
    tool.onPointerMove({ x: 0, y: 120 })
    tool.onPointerUp({ x: 0, y: 120 })

    const controls = store.document?.wires[0]?.control_points ?? []
    expect(controls[0]?.x).toBeCloseTo(18, 6)
    expect(controls[0]?.y).toBeCloseTo(40, 6)
    expect(controls[1]?.x).toBeCloseTo(18, 6)
    expect(controls[1]?.y).toBeCloseTo(80, 6)

    store.undo()
    expect(store.document?.devices[1]?.position).toEqual({ x: 120, y: 0 })
    expect(store.document?.wires[0]?.control_points).toEqual([
      { x: 40, y: -18 },
      { x: 80, y: -18 },
    ])
    expect(store.canUndo).toBe(false)
  })

  it('carries the wire handles along when its devices are nudged (spec W3)', async () => {
    const { store, tool } = await wireDocument()
    store.select([
      { kind: 'device', id: 'a' },
      { kind: 'device', id: 'b' },
    ])

    expect(tool.nudge(0, 1, true)).toBe(true)

    expect(store.document?.wires[0]?.control_points).toEqual([
      { x: 40, y: -6 },
      { x: 80, y: -6 },
    ])
    store.undo()
    expect(store.document?.wires[0]?.control_points).toEqual([
      { x: 40, y: -18 },
      { x: 80, y: -18 },
    ])
    expect(store.canUndo).toBe(false)
  })

  it('carries the wire of wall-attached devices when the host segment is dragged (spec W3)', async () => {
    const { store, tool } = await setupDocument({
      walls: [makeWall({ id: 'w' })],
      circuits: [makeCircuit({ id: 'c' })],
      devices: [
        makeDevice({
          id: 'a',
          attachment: { wall_id: 'w', segment_index: 0, t: 0, side: 'right' },
        }),
        makeDevice({
          id: 'b',
          attachment: { wall_id: 'w', segment_index: 0, t: 120, side: 'right' },
        }),
      ],
      wires: [
        makeWire({
          id: 'wire-1',
          circuit_id: 'c',
          from_device_id: 'a',
          to_device_id: 'b',
          control_points: [
            { x: 40, y: 30 },
            { x: 80, y: 30 },
          ],
        }),
      ],
    })
    store.select([{ kind: 'wall', id: 'w' }])

    tool.onPointerDown({ x: 60, y: 0.5 }, NO_MODIFIERS)
    tool.onPointerMove({ x: 60, y: 20.5 })
    tool.onPointerUp({ x: 60, y: 20.5 })

    const controls = store.document?.wires[0]?.control_points ?? []
    expect(controls[0]?.x).toBeCloseTo(40, 6)
    expect(controls[0]?.y).toBeCloseTo(50, 6)
    expect(controls[1]?.x).toBeCloseTo(80, 6)
    expect(controls[1]?.y).toBeCloseTo(50, 6)
    store.undo()
    expect(store.document?.wires[0]?.control_points).toEqual([
      { x: 40, y: 30 },
      { x: 80, y: 30 },
    ])
  })

  describe('active segment and typed lengths (spec S3b)', () => {
    /** Three segments: 120 east, 96 south, 120 west. */
    const uWall = (overrides: Partial<Wall> = {}): Wall =>
      makeWall({
        id: 'u',
        vertices: [
          { x: 0, y: 0 },
          { x: 120, y: 0 },
          { x: 120, y: 96 },
          { x: 0, y: 96 },
        ],
        ...overrides,
      })

    function type(tool: UseSelectToolReturn, keys: string): boolean[] {
      return [...keys].map((key) => tool.handleKey(key))
    }

    it('makes the pressed segment active, and follows the next press', async () => {
      const { tool } = await setup([uWall()])

      click(tool, 60, 0.5)
      expect(tool.preview.value.activeSegment).toEqual({
        wallId: 'u',
        segmentIndex: 0,
        typed: null,
      })

      click(tool, 120, 50)
      expect(tool.activeSegment.value).toEqual({ wallId: 'u', segmentIndex: 1 })
    })

    it('sets the active segment to the typed length on Enter, as one undo step', async () => {
      const { store, tool } = await setup([uWall()])
      click(tool, 120, 50)

      expect(type(tool, "9'0 1/2")).not.toContain(false)
      expect(tool.preview.value.activeSegment?.typed).toBe("9'0 1/2")
      expect(store.canUndo).toBe(false)
      expect(tool.handleKey('Enter')).toBe(true)

      const [, b, c] = store.document?.walls[0].vertices ?? []
      expect(c.y - b.y).toBeCloseTo(108.5)
      expect(tool.inputBuffer.value).toBe('')
      expect(onSegmentEdit).toHaveBeenLastCalledWith(null)
      expect(tool.activeSegment.value?.segmentIndex).toBe(1)
      store.undo()
      expect(store.document?.walls[0].vertices).toEqual(uWall().vertices)
      expect(store.canUndo).toBe(false)
    })

    it('records no undo step for the length the segment already has', async () => {
      const { store, tool } = await setup([uWall()])
      click(tool, 60, 0)
      type(tool, '120')
      tool.handleKey('Enter')
      expect(store.canUndo).toBe(false)
    })

    it('needs no press on a wall of a single segment', async () => {
      const { store, tool } = await setup([makeWall({ id: 'a' })])
      store.select([{ kind: 'wall', id: 'a' }])

      type(tool, '150')
      tool.handleKey('Enter')

      expect(store.document?.walls[0].vertices[1]).toEqual({ x: 150, y: 0 })
    })

    it('leaves typing alone until a segment of a longer wall is pressed', async () => {
      const { store, tool } = await setup([uWall()])
      store.select([{ kind: 'wall', id: 'u' }])
      expect(tool.activeSegment.value).toBeNull()
      expect(tool.handleKey('5')).toBe(false)
    })

    it('edits the typed text with Backspace, which is free again once it is empty', async () => {
      const { tool } = await setup([uWall()])
      click(tool, 60, 0)

      type(tool, '12')
      expect(tool.handleKey('Backspace')).toBe(true)
      expect(tool.inputBuffer.value).toBe('1')
      expect(tool.handleKey('Backspace')).toBe(true)
      expect(tool.handleKey('Backspace')).toBe(false)
    })

    it('leaves Enter, a leading Space, Tab, Delete and letters to the editor', async () => {
      const { tool } = await setup([uWall()])
      click(tool, 60, 0)
      for (const key of ['Enter', ' ', 'Tab', 'Delete', 'k', 'j', 'w', 'ArrowLeft']) {
        expect(tool.handleKey(key), key).toBe(false)
      }
    })

    it('drops the typed text on the first Esc and the selection on the second', async () => {
      const { store, tool } = await setup([uWall()])
      click(tool, 60, 0)
      type(tool, '12')

      expect(tool.handleKey('Escape')).toBe(true)
      expect(tool.inputBuffer.value).toBe('')
      expect(store.selectedWallIds.size).toBe(1)

      tool.handleKey('Escape')
      expect(store.selectedWallIds.size).toBe(0)
      expect(tool.activeSegment.value).toBeNull()
    })

    it('refuses typing on a locked segment and says why', async () => {
      const { tool } = await setup([uWall({ locked_segments: [0] })])
      click(tool, 60, 0)

      expect(tool.handleKey('5')).toBe(true)

      expect(tool.inputBuffer.value).toBe('')
      expect(onSegmentEdit).toHaveBeenLastCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('Segment 1 is locked'),
          blockingSegments: [0],
        }),
      )
    })

    it('reports blocking locks and keeps the text so it can be corrected', async () => {
      const { store, tool } = await setup([uWall({ locked_segments: [0, 2] })])
      click(tool, 120, 50)
      type(tool, '50')
      tool.handleKey('Enter')

      expect(onSegmentEdit).toHaveBeenLastCalledWith(
        expect.objectContaining({ blockingSegments: [0, 2] }),
      )
      expect(tool.inputBuffer.value).toBe('50')
      expect(store.document?.walls[0].vertices).toEqual(uWall().vertices)
    })

    it('drops the active segment and the typed text when the selection changes', async () => {
      const { store, tool } = await setup([
        uWall(),
        makeWall({
          id: 'b',
          vertices: [
            { x: 0, y: 300 },
            { x: 120, y: 300 },
          ],
        }),
      ])
      click(tool, 60, 0)
      type(tool, '5')

      click(tool, 60, 300, true)
      expect(tool.activeSegment.value).toBeNull()
      expect(tool.inputBuffer.value).toBe('')

      store.select([{ kind: 'wall', id: 'u' }])
      expect(tool.activeSegment.value).toBeNull()
    })

    it('drops them when the wall opens, splits or is undone into other segments', async () => {
      const { store, tool } = await setup([uWall({ closed: true })])
      click(tool, 120, 50)
      type(tool, '5')

      // Opening the loop keeps its id and segment count but renumbers the segments.
      store.mutate({ type: 'splitWall', wallId: 'u', at: { vertex_index: 2 }, newWallId: 'n' })
      expect(store.document?.walls[0].closed).toBe(false)
      expect(tool.activeSegment.value).toBeNull()
      expect(tool.inputBuffer.value).toBe('')

      click(tool, 120, 50)
      expect(tool.activeSegment.value).not.toBeNull()
      store.undo()
      expect(tool.activeSegment.value).toBeNull()
    })

    it('drops them when the tool is put away', async () => {
      const { tool } = await setup([uWall()])
      click(tool, 60, 0)
      type(tool, '5')
      tool.deactivate()
      expect(tool.activeSegment.value).toBeNull()
      expect(tool.inputBuffer.value).toBe('')
    })

    it('starts over on a press, and keeps typed gaps for the drag', async () => {
      const { tool } = await setup([uWall()])
      click(tool, 60, 0)
      type(tool, '5')

      tool.onPointerDown({ x: 60, y: 0 }, NO_MODIFIERS)
      expect(tool.inputBuffer.value).toBe('')
      tool.onPointerMove({ x: 60, y: 20 })
      type(tool, '7')
      expect(tool.inputBuffer.value).toBe('7')
      expect(tool.preview.value.activeSegment?.typed).toBeNull()
    })

    it('activates the segment under a point for the menu, selecting its wall alone', async () => {
      const { store, tool } = await setupDocument({
        walls: [uWall()],
        labels: [makeLabel({ id: 'l', position: { x: 300, y: 300 } })],
      })
      store.select([
        { kind: 'wall', id: 'u' },
        { kind: 'label', id: 'l' },
      ])

      expect(tool.activateSegmentAt({ x: 120, y: 50 })).toBe(true)

      expect([...store.selection.values()]).toEqual([{ kind: 'wall', id: 'u' }])
      expect(tool.activeSegment.value).toEqual({ wallId: 'u', segmentIndex: 1 })
    })

    it('activates nothing off the walls, on another element, or during a drag', async () => {
      const { store, tool } = await setupDocument({
        walls: [uWall()],
        labels: [makeLabel({ id: 'l', position: { x: 300, y: 300 } })],
      })
      expect(tool.activateSegmentAt({ x: 60, y: 50 })).toBe(false)
      expect(tool.activateSegmentAt({ x: 300, y: 300 })).toBe(false)
      expect(store.selection.size).toBe(0)

      click(tool, 60, 0)
      tool.onPointerDown({ x: 60, y: 0 }, NO_MODIFIERS)
      tool.onPointerMove({ x: 60, y: 20 })
      expect(tool.activateSegmentAt({ x: 120, y: 50 })).toBe(false)
      expect(tool.isDragging.value).toBe(true)
    })

    it('has no active segment while the wall layer cannot be edited (spec E7)', async () => {
      const editable = ref(true)
      const { store, tool } = await setupDocument(
        { walls: [makeWall({ id: 'a' })] },
        null,
        () => editable.value,
      )
      store.select([{ kind: 'wall', id: 'a' }])
      expect(tool.activeSegment.value).not.toBeNull()

      editable.value = false
      expect(tool.activeSegment.value).toBeNull()
      expect(tool.handleKey('5')).toBe(false)
    })
  })

  describe('Ctrl-drag duplicates devices (spec D3)', () => {
    const AT_A = { x: 200, y: 200 }
    const AT_B = { x: 300, y: 200 }

    function light(id: string, position: Point) {
      return makeDevice({ id, type: 'ceiling_light', attachment: null, position: { ...position } })
    }

    function ctrlDrag(tool: UseSelectToolReturn, from: Point, to: Point): void {
      tool.onPointerDown(from, CTRL)
      tool.onPointerMove(to)
      tool.onPointerUp(to)
    }

    /** Two wired lights, one of them switched from a wall-mounted switch. */
    async function wiredDocument(isKindEditable?: (kind: string) => boolean) {
      const wall = makeWall({ id: 'w' })
      const attached = makeDevice({
        id: 'sw',
        type: 'switch',
        label: 'Hall',
        load_w: 40,
        notes: 'dimmer',
        attachment: { wall_id: 'w', segment_index: 0, t: 60, side: 'left' },
      })
      const setupResult = await setupDocument(
        {
          walls: [wall],
          devices: [light('a', AT_A), light('b', AT_B), attached],
          circuits: [makeCircuit({ id: 'c' })],
          wires: [
            makeWire({ id: 'wire', circuit_id: 'c', from_device_id: 'a', to_device_id: 'b' }),
          ],
          control_links: [{ id: 'link', switch_id: 'sw', target_id: 'a', kind: 'controls' }],
        },
        null,
        isKindEditable,
      )
      const before = structuredClone(setupResult.store.document)
      if (!before) throw new Error('no document')
      return { ...setupResult, before }
    }

    it('drags a selected copy and leaves the original, its wires and its links alone', async () => {
      const { store, tool, before } = await wiredDocument()

      ctrlDrag(tool, AT_A, { x: 220, y: 240 })

      const devices = store.document?.devices ?? []
      expect(devices.slice(0, 3)).toEqual(before.devices)
      expect(devices).toHaveLength(4)
      const copy = devices[3]
      expect(copy).toEqual({ ...before.devices[0], id: copy.id, position: { x: 220, y: 240 } })
      expect(store.document?.wires).toEqual(before.wires)
      expect(store.document?.control_links).toEqual(before.control_links)
      expect([...store.selection.values()]).toEqual([{ kind: 'device', id: copy.id }])
    })

    it('undoes and redoes the whole gesture as one step', async () => {
      const { store, tool, before } = await wiredDocument()

      tool.onPointerDown(AT_A, CTRL)
      tool.onPointerMove({ x: 210, y: 210 })
      tool.onPointerMove({ x: 230, y: 250 })
      tool.onPointerUp({ x: 230, y: 250 })
      const after = structuredClone(store.document)

      store.undo()
      expect(store.document?.devices).toEqual(before.devices)
      expect(store.canUndo).toBe(false)
      store.redo()
      expect(store.document?.devices).toEqual(after?.devices)
    })

    it('slides a copy of a wall device along its wall with live chips and typed gaps', async () => {
      const { store, tool, before } = await wiredDocument()

      tool.onPointerDown({ x: 60, y: -3 }, CTRL)
      tool.onPointerMove({ x: 80, y: -3 })
      expect(tool.preview.value.chips).toHaveLength(2)
      for (const key of ['1', '2', 'Enter']) tool.handleKey(key)

      const devices = store.document?.devices ?? []
      expect(devices).toHaveLength(4)
      expect(devices[2]).toEqual(before.devices[2])
      expect(devices[3]).toMatchObject({
        type: 'switch',
        label: 'Hall',
        load_w: 40,
        notes: 'dimmer',
        attachment: { wall_id: 'w', segment_index: 0 },
      })
      expect(devices[3].attachment?.t).toBeCloseTo(12, 6)
      store.undo()
      expect(store.document?.devices).toEqual(before.devices)
      expect(store.canUndo).toBe(false)
    })

    it('selects on a Ctrl-click like a plain click, without copying', async () => {
      const { store, tool, before } = await wiredDocument()

      tool.onPointerDown(AT_A, CTRL)
      tool.onPointerMove({ x: 200.5, y: 200 })
      tool.onPointerUp({ x: 200.5, y: 200 })

      expect(store.document?.devices).toEqual(before.devices)
      expect(store.canUndo).toBe(false)
      expect([...store.selection.values()]).toEqual([{ kind: 'device', id: 'a' }])
    })

    it('leaves no copy and restores the selection when Esc cancels', async () => {
      const { store, tool, before } = await wiredDocument()
      const selection = [
        { kind: 'device' as const, id: 'a' },
        { kind: 'device' as const, id: 'b' },
      ]
      store.select(selection)

      tool.onPointerDown(AT_A, CTRL)
      tool.onPointerMove({ x: 220, y: 240 })
      expect(store.document?.devices).toHaveLength(5)
      expect(tool.isDuplicating.value).toBe(true)
      tool.handleKey('Escape')
      tool.onPointerUp({ x: 220, y: 240 })

      expect(tool.isDuplicating.value).toBe(false)
      expect(store.document?.devices).toEqual(before.devices)
      expect(store.canUndo).toBe(false)
      expect([...store.selection.values()]).toEqual(selection)
    })

    it('does not bring back a selection cleared during the drag when the tool is dropped', async () => {
      const { store, tool, before } = await wiredDocument()

      tool.onPointerDown(AT_A, CTRL)
      tool.onPointerMove({ x: 220, y: 240 })
      store.clearSelection()
      tool.deactivate()

      expect(store.document?.devices).toEqual(before.devices)
      expect(store.selection.size).toBe(0)
    })

    it('ignores arrow nudges mid-drag, so Esc still removes the copy', async () => {
      const { store, tool, before } = await wiredDocument()

      tool.onPointerDown(AT_A, CTRL)
      tool.onPointerMove({ x: 220, y: 240 })
      expect(tool.nudge(1, 0, false)).toBe(false)
      tool.onPointerMove({ x: 230, y: 240 })
      tool.handleKey('Escape')

      expect(store.document?.devices).toEqual(before.devices)
      expect(store.canUndo).toBe(false)
    })

    it('leaves no copy stacked on the original when dropped back in place', async () => {
      const { store, tool, before } = await wiredDocument()

      tool.onPointerDown(AT_A, CTRL)
      tool.onPointerMove({ x: 220, y: 240 })
      tool.onPointerMove(AT_A)
      tool.onPointerUp(AT_A)

      expect(store.document?.devices).toEqual(before.devices)
      expect(store.canUndo).toBe(false)
      expect([...store.selection.values()]).toEqual([{ kind: 'device', id: 'a' }])
    })

    it('copies only the devices a multi-selection drag would move', async () => {
      const { store, tool, before } = await wiredDocument()
      store.select([
        { kind: 'device', id: 'a' },
        { kind: 'device', id: 'b' },
        { kind: 'device', id: 'sw' },
        { kind: 'wall', id: 'w' },
      ])

      ctrlDrag(tool, AT_A, { x: 210, y: 230 })

      const devices = store.document?.devices ?? []
      expect(devices.slice(0, 3)).toEqual(before.devices)
      expect(devices.slice(3).map((device) => device.position)).toEqual([
        { x: 210, y: 230 },
        { x: 310, y: 230 },
      ])
      expect(store.document?.walls).toEqual(before.walls)
      expect([...store.selection.values()]).toEqual(
        devices.slice(3).map((device) => ({ kind: 'device', id: device.id })),
      )
      store.undo()
      expect(store.document?.devices).toEqual(before.devices)
      expect(store.canUndo).toBe(false)
    })

    it('treats the only device of a mixed selection as a lone device', async () => {
      const { store, tool, before } = await wiredDocument()
      store.select([
        { kind: 'device', id: 'sw' },
        { kind: 'wall', id: 'w' },
      ])

      ctrlDrag(tool, { x: 60, y: -3 }, { x: 80, y: -3 })

      expect(store.document?.walls).toEqual(before.walls)
      expect(store.document?.devices).toHaveLength(4)
      expect(store.document?.devices[3].attachment?.t).toBeCloseTo(80, 6)
    })

    it('moves other kinds as a plain drag does', async () => {
      const { store, tool } = await setupDocument({
        labels: [makeLabel({ id: 'l', position: { x: 0, y: 200 } })],
      })

      ctrlDrag(tool, { x: 0, y: 200 }, { x: 20, y: 210 })

      expect(store.document?.labels).toHaveLength(1)
      expect(store.document?.labels[0].position).toEqual({ x: 20, y: 210 })
    })

    it('copies nothing while the device layer is hidden or locked (spec E7)', async () => {
      const { store, tool, before } = await wiredDocument(
        (kind) => kind !== 'device' && kind !== 'wire',
      )

      ctrlDrag(tool, AT_A, { x: 220, y: 240 })

      expect(store.document?.devices).toEqual(before.devices)
      expect(store.canUndo).toBe(false)
    })
  })
})
