import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/client'
import { getPlan, getPlanRevision, savePlanDocument, updatePlanMetadata } from '@/persistence/plans'
import { useEditorStore } from '@/stores/editor'
import { usePreferencesStore } from '@/stores/preferences'
import type {
  FreeGuide,
  Joint,
  PlanDocument,
  Point,
  PointGuide,
  SurfaceGuide,
  Wall,
} from '@/types/plan'
import { CIRCUIT_PALETTE } from '@/utils/circuits'
import { deriveJoints, wireEndpoint } from '@/utils/geometry'
import {
  makeCircuit,
  makeControlLink,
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

describe('useEditorStore autosave', () => {
  beforeEach(() => {
    window.localStorage.clear()
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('saves once, two seconds after the last mutation, with the current revision', async () => {
    vi.mocked(getPlan).mockResolvedValue(makePlan())
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
    const store = useEditorStore()
    await store.loadPlan('plan-1')

    store.mutate({ type: 'setViewport', viewport: { center: { x: 10, y: 20 }, zoom: 2 } })
    await vi.advanceTimersByTimeAsync(1500)
    expect(savePlanDocument).not.toHaveBeenCalled()

    store.mutate({ type: 'setViewport', viewport: { center: { x: 30, y: 40 }, zoom: 2 } })
    await vi.advanceTimersByTimeAsync(1999)
    expect(savePlanDocument).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(savePlanDocument).toHaveBeenCalledTimes(1)
    expect(savePlanDocument).toHaveBeenCalledWith('plan-1', {
      revision: 3,
      document: makeDocument({ viewport: { center: { x: 30, y: 40 }, zoom: 2 } }),
    })
    expect(store.revision).toBe(4)
    expect(store.saveState).toBe('saved')
  })

  it('adopts the new revision so the next save uses it', async () => {
    vi.mocked(getPlan).mockResolvedValue(makePlan())
    vi.mocked(savePlanDocument)
      .mockResolvedValueOnce({ revision: 4 })
      .mockResolvedValueOnce({ revision: 5 })
    const store = useEditorStore()
    await store.loadPlan('plan-1')

    store.mutate({ type: 'setViewport', viewport: { center: { x: 1, y: 1 }, zoom: 1 } })
    await vi.advanceTimersByTimeAsync(2000)
    store.mutate({ type: 'setViewport', viewport: { center: { x: 2, y: 2 }, zoom: 1 } })
    await vi.advanceTimersByTimeAsync(2000)

    expect(savePlanDocument).toHaveBeenCalledTimes(2)
    expect(vi.mocked(savePlanDocument).mock.calls[1]?.[1]?.revision).toBe(4)
    expect(store.revision).toBe(5)
  })

  it('holds the edits and asks, instead of reloading, when a save hits a conflict', async () => {
    vi.mocked(getPlan).mockResolvedValue(makePlan())
    vi.mocked(savePlanDocument).mockRejectedValue(new ApiError(409, 'Revision conflict'))
    const store = useEditorStore()
    await store.loadPlan('plan-1')

    store.mutate({ type: 'setViewport', viewport: { center: { x: 10, y: 20 }, zoom: 2 } })
    await vi.advanceTimersByTimeAsync(2000)

    expect(store.outsideChange).toBe('conflict')
    expect(getPlan).toHaveBeenCalledTimes(1)
    expect(store.document?.viewport.zoom).toBe(2)
    expect(store.saveState).not.toBe('error')
  })

  it('surfaces non-conflict save failures without reloading', async () => {
    vi.mocked(getPlan).mockResolvedValue(makePlan())
    vi.mocked(savePlanDocument).mockRejectedValue(new ApiError(500, 'boom'))
    const store = useEditorStore()
    await store.loadPlan('plan-1')

    store.mutate({ type: 'setViewport', viewport: { center: { x: 1, y: 1 }, zoom: 1 } })
    await vi.advanceTimersByTimeAsync(2000)
    await vi.advanceTimersByTimeAsync(0)

    expect(getPlan).toHaveBeenCalledTimes(1)
    expect(store.saveState).toBe('error')
    expect(store.saveError).toBe('boom')
  })

  it('flushPendingSave saves immediately without waiting for the debounce', async () => {
    vi.mocked(getPlan).mockResolvedValue(makePlan())
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
    const store = useEditorStore()
    await store.loadPlan('plan-1')

    store.mutate({ type: 'setViewport', viewport: { center: { x: 7, y: 7 }, zoom: 1 } })
    await store.flushPendingSave()

    expect(savePlanDocument).toHaveBeenCalledTimes(1)
    expect(store.saveState).toBe('saved')
    await vi.advanceTimersByTimeAsync(5000)
    expect(savePlanDocument).toHaveBeenCalledTimes(1)
  })

  it('addWall appends the wall, bumps the document version and autosaves it', async () => {
    vi.mocked(getPlan).mockResolvedValue(makePlan())
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
    const store = useEditorStore()
    await store.loadPlan('plan-1')
    const versionBefore = store.documentVersion

    const wall = makeWall({ id: 'wall-new' })
    store.mutate({ type: 'addWall', wall })

    expect(store.document?.walls).toEqual([wall])
    expect(store.documentVersion).toBe(versionBefore + 1)

    await vi.advanceTimersByTimeAsync(2000)
    expect(savePlanDocument).toHaveBeenCalledWith('plan-1', {
      revision: 3,
      document: makeDocument({ walls: [wall] }),
    })
  })

  it('setActiveTool writes the tool into the document and autosaves it like the viewport', async () => {
    vi.mocked(getPlan).mockResolvedValue(makePlan())
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
    const store = useEditorStore()
    await store.loadPlan('plan-1')

    store.mutate({ type: 'setActiveTool', toolId: 'wall' })

    expect(store.document?.active_tool).toBe('wall')
    await vi.advanceTimersByTimeAsync(2000)
    expect(savePlanDocument).toHaveBeenCalledWith('plan-1', {
      revision: 3,
      document: makeDocument({ active_tool: 'wall' }),
    })
  })

  it('setActiveMode writes the mode into the document and autosaves it like the active tool (spec E10)', async () => {
    vi.mocked(getPlan).mockResolvedValue(makePlan())
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
    const store = useEditorStore()
    await store.loadPlan('plan-1')

    store.mutate({ type: 'setActiveMode', modeId: 'electrical' })

    expect(store.document?.active_mode).toBe('electrical')
    expect(store.canUndo).toBe(false)
    await vi.advanceTimersByTimeAsync(2000)
    expect(savePlanDocument).toHaveBeenCalledWith('plan-1', {
      revision: 3,
      document: makeDocument({ active_mode: 'electrical' }),
    })
  })

  it('setDisplayPrecision writes the override, drives displayPrecisionIn and autosaves, without entering the history', async () => {
    vi.mocked(getPlan).mockResolvedValue(makePlan())
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
    const store = useEditorStore()
    await store.loadPlan('plan-1')
    expect(store.displayPrecisionIn).toBe(1 / 8)

    store.mutate({ type: 'setDisplayPrecision', precisionIn: 0.25 })

    expect(store.displayPrecisionIn).toBe(0.25)
    expect(store.canUndo).toBe(false)
    await vi.advanceTimersByTimeAsync(2000)
    expect(savePlanDocument).toHaveBeenCalledWith('plan-1', {
      revision: 3,
      document: makeDocument({ display_precision_in: 0.25 }),
    })
  })

  it('formats a plan without an override at the app-wide precision, live, and never writes it', async () => {
    vi.mocked(getPlan).mockResolvedValue(makePlan())
    const store = useEditorStore()
    const preferences = usePreferencesStore()
    await store.loadPlan('plan-1')

    preferences.displayPrecisionIn = 0.5
    expect(store.displayPrecisionIn).toBe(0.5)
    expect(store.document?.display_precision_in).toBeNull()

    store.mutate({ type: 'setDisplayPrecision', precisionIn: 0.25 })
    expect(store.displayPrecisionIn).toBe(0.25)

    store.mutate({ type: 'setDisplayPrecision', precisionIn: null })
    expect(store.displayPrecisionIn).toBe(0.5)
  })

  it('setThicknessPresets replaces the preset list and autosaves, without entering the history', async () => {
    vi.mocked(getPlan).mockResolvedValue(makePlan())
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
    const store = useEditorStore()
    await store.loadPlan('plan-1')

    store.mutate({ type: 'setThicknessPresets', presetsIn: [12, 6, 3.5] })

    expect(store.document?.thickness_presets_in).toEqual([12, 6, 3.5])
    expect(store.canUndo).toBe(false)
    await vi.advanceTimersByTimeAsync(2000)
    expect(savePlanDocument).toHaveBeenCalledWith('plan-1', {
      revision: 3,
      document: makeDocument({ thickness_presets_in: [12, 6, 3.5] }),
    })
  })

  it('setPresetList replaces the named preset list and autosaves, without entering the history', async () => {
    vi.mocked(getPlan).mockResolvedValue(makePlan())
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
    const store = useEditorStore()
    await store.loadPlan('plan-1')

    store.mutate({ type: 'setPresetList', name: 'door_width', valuesIn: [24, 28, 30, 32, 36, 54] })

    expect(store.document?.preset_lists.door_width).toEqual([24, 28, 30, 32, 36, 54])
    expect(store.canUndo).toBe(false)
    await vi.advanceTimersByTimeAsync(2000)
    expect(savePlanDocument).toHaveBeenCalledWith('plan-1', {
      revision: 3,
      document: makeDocument({ preset_lists: { door_width: [24, 28, 30, 32, 36, 54] } }),
    })
  })

  it('updateCurrentPlanMetadata patches the plan and adopts the returned metadata and revision', async () => {
    vi.mocked(getPlan).mockResolvedValue(makePlan())
    vi.mocked(updatePlanMetadata).mockResolvedValue(
      makePlan({ name: 'Cellar', description: 'Reno 2026', revision: 5 }),
    )
    const store = useEditorStore()
    await store.loadPlan('plan-1')

    await store.updateCurrentPlanMetadata({ name: 'Cellar', description: 'Reno 2026' })

    expect(updatePlanMetadata).toHaveBeenCalledWith('plan-1', {
      name: 'Cellar',
      description: 'Reno 2026',
    })
    expect(store.plan?.name).toBe('Cellar')
    expect(store.plan?.description).toBe('Reno 2026')
    expect(store.revision).toBe(5)
  })

  it('mutate does nothing before a plan is loaded', async () => {
    const store = useEditorStore()
    store.mutate({ type: 'setViewport', viewport: { center: { x: 1, y: 1 }, zoom: 1 } })
    await vi.advanceTimersByTimeAsync(5000)
    expect(savePlanDocument).not.toHaveBeenCalled()
    expect(store.document).toBeNull()
  })
})

describe('useEditorStore undo/redo', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.mocked(getPlan).mockResolvedValue(makePlan())
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function loadedStore() {
    const store = useEditorStore()
    await store.loadPlan('plan-1')
    return store
  }

  it('undoes and redoes addWall, tracking canUndo/canRedo', async () => {
    const store = await loadedStore()
    expect(store.canUndo).toBe(false)

    const wall = makeWall({ id: 'w1' })
    store.mutate({ type: 'addWall', wall })
    expect(store.canUndo).toBe(true)
    expect(store.canRedo).toBe(false)

    store.undo()
    expect(store.document?.walls).toEqual([])
    expect(store.canUndo).toBe(false)
    expect(store.canRedo).toBe(true)

    store.redo()
    expect(store.document?.walls).toEqual([wall])
    expect(store.canUndo).toBe(true)
    expect(store.canRedo).toBe(false)
  })

  it('undoes updateWall back to the previous wall and redoes the replacement', async () => {
    const store = await loadedStore()
    const original = makeWall({ id: 'w1' })
    const updated = makeWall({ id: 'w1', thickness_in: 12 })
    store.mutate({ type: 'addWall', wall: original })
    store.mutate({ type: 'updateWall', wallId: 'w1', wall: updated })

    store.undo()
    expect(store.document?.walls).toEqual([original])
    store.redo()
    expect(store.document?.walls).toEqual([updated])
  })

  it('reference change and swap round-trip through undo/redo without touching attachments (spec S1a)', async () => {
    const store = await loadedStore()
    const wall = makeWall({ id: 'wall-1', reference: 'left' })
    const opening = makeOpening()
    const device = makeDevice()
    store.mutate({ type: 'addWall', wall })
    store.mutate({ type: 'addOpening', opening })
    store.mutate({ type: 'addDevice', device })

    // Swap sides: left -> right, geometry re-offsets, reference line stays put.
    store.mutate({ type: 'updateWall', wallId: 'wall-1', wall: { ...wall, reference: 'right' } })
    expect(store.document?.walls[0].reference).toBe('right')
    expect(store.document?.walls[0].vertices).toEqual(wall.vertices)
    // Attachments are parametric on the reference line — stored data untouched.
    expect(store.document?.openings[0]).toBe(opening)
    expect(store.document?.devices[0]).toBe(device)
    expect(store.document?.devices[0].attachment).toEqual({
      wall_id: 'wall-1',
      segment_index: 0,
      t: 60,
      side: 'left',
    })

    store.undo()
    expect(store.document?.walls[0].reference).toBe('left')
    expect(store.document?.openings[0]).toBe(opening)
    expect(store.document?.devices[0]).toBe(device)

    store.redo()
    expect(store.document?.walls[0].reference).toBe('right')
    expect(store.document?.walls[0].vertices).toEqual(wall.vertices)
    expect(store.document?.openings[0]).toBe(opening)
    expect(store.document?.devices[0]).toBe(device)
  })

  it('undoing removeWall restores the wall at its original index', async () => {
    const store = await loadedStore()
    const walls = [makeWall({ id: 'a' }), makeWall({ id: 'b' }), makeWall({ id: 'c' })]
    for (const wall of walls) store.mutate({ type: 'addWall', wall })

    store.mutate({ type: 'removeWall', wallId: 'b' })
    expect(store.document?.walls.map((w) => w.id)).toEqual(['a', 'c'])

    store.undo()
    expect(store.document?.walls.map((w) => w.id)).toEqual(['a', 'b', 'c'])
  })

  it('excludes setActiveTool from the history: undo skips over tool changes', async () => {
    const store = await loadedStore()
    store.mutate({ type: 'addWall', wall: makeWall({ id: 'w1' }) })
    store.mutate({ type: 'setActiveTool', toolId: 'device' })

    store.undo()
    expect(store.document?.walls).toEqual([])
    expect(store.document?.active_tool).toBe('device')
    expect(store.canUndo).toBe(false)
  })

  it('excludes setActiveMode from the history: undo skips over mode changes', async () => {
    const store = await loadedStore()
    store.mutate({ type: 'addWall', wall: makeWall({ id: 'w1' }) })
    store.mutate({ type: 'setActiveMode', modeId: 'electrical' })

    store.undo()
    expect(store.document?.walls).toEqual([])
    expect(store.document?.active_mode).toBe('electrical')
    expect(store.canUndo).toBe(false)
  })

  it('excludes setViewport from the history: undo skips over viewport changes', async () => {
    const store = await loadedStore()
    store.mutate({ type: 'addWall', wall: makeWall({ id: 'w1' }) })
    store.mutate({ type: 'setViewport', viewport: { center: { x: 9, y: 9 }, zoom: 2 } })

    store.undo()
    expect(store.document?.walls).toEqual([])
    expect(store.document?.viewport).toEqual({ center: { x: 9, y: 9 }, zoom: 2 })
    expect(store.canUndo).toBe(false)
  })

  it('ignores mutations whose target wall does not exist', async () => {
    const store = await loadedStore()
    store.mutate({ type: 'updateWall', wallId: 'ghost', wall: makeWall({ id: 'ghost' }) })
    store.mutate({ type: 'removeWall', wallId: 'ghost' })
    expect(store.canUndo).toBe(false)
    expect(store.document?.walls).toEqual([])
  })

  it('coalesces a transaction of many mutations into ONE undo step', async () => {
    const store = await loadedStore()
    const original = makeWall({ id: 'w1' })
    store.mutate({ type: 'addWall', wall: original })

    store.beginTransaction()
    for (let step = 1; step <= 5; step++) {
      store.mutate({
        type: 'updateWall',
        wallId: 'w1',
        wall: makeWall({
          id: 'w1',
          vertices: [
            { x: step, y: 0 },
            { x: 120 + step, y: 0 },
          ],
        }),
      })
    }
    store.commitTransaction()

    expect(store.document?.walls[0]?.vertices[0]).toEqual({ x: 5, y: 0 })
    store.undo()
    expect(store.document?.walls).toEqual([original])
    store.redo()
    expect(store.document?.walls[0]?.vertices[0]).toEqual({ x: 5, y: 0 })
  })

  it('abortTransaction reverts its mutations and records nothing', async () => {
    const store = await loadedStore()
    const original = makeWall({ id: 'w1' })
    store.mutate({ type: 'addWall', wall: original })

    store.beginTransaction()
    store.mutate({
      type: 'updateWall',
      wallId: 'w1',
      wall: makeWall({ id: 'w1', thickness_in: 9 }),
    })
    store.mutate({ type: 'addWall', wall: makeWall({ id: 'w2' }) })
    store.abortTransaction()

    expect(store.document?.walls).toEqual([original])
    store.undo()
    expect(store.document?.walls).toEqual([])
  })

  it('clears the redo stack on a new mutation', async () => {
    const store = await loadedStore()
    store.mutate({ type: 'addWall', wall: makeWall({ id: 'w1' }) })
    store.undo()
    expect(store.canRedo).toBe(true)

    store.mutate({ type: 'addWall', wall: makeWall({ id: 'w2' }) })
    expect(store.canRedo).toBe(false)
  })

  it('caps the history depth at 100 steps', async () => {
    const store = await loadedStore()
    for (let i = 0; i < 105; i++) {
      store.mutate({ type: 'addWall', wall: makeWall({ id: `w${i}` }) })
    }
    let undos = 0
    while (store.canUndo) {
      store.undo()
      undos++
    }
    expect(undos).toBe(100)
    expect(store.document?.walls).toHaveLength(5)
  })

  it('undo and redo schedule an autosave', async () => {
    const store = await loadedStore()
    store.mutate({ type: 'addWall', wall: makeWall({ id: 'w1' }) })
    await vi.advanceTimersByTimeAsync(2000)
    vi.mocked(savePlanDocument).mockClear()

    store.undo()
    await vi.advanceTimersByTimeAsync(2000)
    expect(savePlanDocument).toHaveBeenCalledTimes(1)

    store.redo()
    await vi.advanceTimersByTimeAsync(2000)
    expect(savePlanDocument).toHaveBeenCalledTimes(2)
  })
})

describe('useEditorStore selection', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.mocked(getPlan).mockResolvedValue(
      makePlan({
        document: makeDocument({ walls: [makeWall({ id: 'a' }), makeWall({ id: 'b' })] }),
      }),
    )
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function loadedStore() {
    const store = useEditorStore()
    await store.loadPlan('plan-1')
    return store
  }

  it('supports replace, add and toggle selection modes', async () => {
    const store = await loadedStore()
    store.select([{ kind: 'wall', id: 'a' }])
    expect(store.isSelected({ kind: 'wall', id: 'a' })).toBe(true)

    store.select([{ kind: 'wall', id: 'b' }], 'add')
    expect(store.selectedWallIds).toEqual(new Set(['a', 'b']))

    store.select([{ kind: 'wall', id: 'a' }], 'toggle')
    expect(store.selectedWallIds).toEqual(new Set(['b']))

    store.select([{ kind: 'wall', id: 'a' }], 'replace')
    expect(store.selectedWallIds).toEqual(new Set(['a']))

    store.clearSelection()
    expect(store.selectedWallIds.size).toBe(0)
  })

  it('exposes the selected walls in document order', async () => {
    const store = await loadedStore()
    store.select([
      { kind: 'wall', id: 'b' },
      { kind: 'wall', id: 'a' },
    ])
    expect(store.selectedWalls.map((wall) => wall.id)).toEqual(['a', 'b'])
  })

  it('prunes the selection when a selected wall is removed, and on undo of addWall', async () => {
    const store = await loadedStore()
    store.select([{ kind: 'wall', id: 'a' }])
    store.mutate({ type: 'removeWall', wallId: 'a' })
    expect(store.selectedWallIds.size).toBe(0)

    store.mutate({ type: 'addWall', wall: makeWall({ id: 'new' }) })
    store.select([{ kind: 'wall', id: 'new' }])
    store.undo()
    expect(store.selectedWallIds.size).toBe(0)
  })

  it('deleteSelection removes every selected wall as a single undo step', async () => {
    const store = await loadedStore()
    store.select([
      { kind: 'wall', id: 'a' },
      { kind: 'wall', id: 'b' },
    ])
    store.deleteSelection()
    expect(store.document?.walls).toEqual([])
    expect(store.selectedWallIds.size).toBe(0)

    store.undo()
    expect(store.document?.walls.map((wall) => wall.id)).toEqual(['a', 'b'])
    expect(store.canUndo).toBe(false)
  })
})

describe('useEditorStore structure element commands', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function loadedStore(document = makeDocument()) {
    vi.mocked(getPlan).mockResolvedValue(makePlan({ document }))
    const store = useEditorStore()
    await store.loadPlan('plan-1')
    return store
  }

  it('add/update/removeOpening apply and their inverses undo exactly', async () => {
    const store = await loadedStore(makeDocument({ walls: [makeWall()] }))
    const opening = makeOpening({ id: 'o1' })
    const updated = makeOpening({ id: 'o1', t: 90, hinge: 'right', swing: 'out' })

    store.mutate({ type: 'addOpening', opening })
    store.mutate({ type: 'updateOpening', openingId: 'o1', opening: updated })
    store.mutate({ type: 'removeOpening', openingId: 'o1' })
    expect(store.document?.openings).toEqual([])

    store.undo()
    expect(store.document?.openings).toEqual([updated])
    store.undo()
    expect(store.document?.openings).toEqual([opening])
    store.undo()
    expect(store.document?.openings).toEqual([])
    expect(store.canUndo).toBe(false)

    store.redo()
    expect(store.document?.openings).toEqual([opening])
  })

  it('add/update/removeStairs apply and their inverses undo exactly', async () => {
    const store = await loadedStore()
    const stairs = makeStairs({ id: 's1' })
    const updated = makeStairs({ id: 's1', length_in: 120, direction: 'down' })

    store.mutate({ type: 'addStairs', stairs })
    store.mutate({ type: 'updateStairs', stairsId: 's1', stairs: updated })
    expect(store.document?.stairs).toEqual([updated])

    store.mutate({ type: 'removeStairs', stairsId: 's1' })
    expect(store.document?.stairs).toEqual([])

    store.undo()
    expect(store.document?.stairs).toEqual([updated])
    store.undo()
    expect(store.document?.stairs).toEqual([stairs])
  })

  it('add/update/removeLabel apply and their inverses undo exactly', async () => {
    const store = await loadedStore()
    const label = makeLabel({ id: 'l1' })
    const updated = makeLabel({ id: 'l1', text: 'Kitchen', size_in: 12 })

    store.mutate({ type: 'addLabel', label })
    store.mutate({ type: 'updateLabel', labelId: 'l1', label: updated })
    expect(store.document?.labels).toEqual([updated])

    store.mutate({ type: 'removeLabel', labelId: 'l1' })
    store.undo()
    expect(store.document?.labels).toEqual([updated])
    store.undo()
    expect(store.document?.labels).toEqual([label])
  })

  it('add/update/removeDimension apply and their inverses undo exactly', async () => {
    const store = await loadedStore()
    const dimension = makeDimension({ id: 'd1' })
    const updated = makeDimension({ id: 'd1', offset_in: -24 })

    store.mutate({ type: 'addDimension', dimension })
    store.mutate({ type: 'updateDimension', dimensionId: 'd1', dimension: updated })
    expect(store.document?.dimensions).toEqual([updated])

    store.mutate({ type: 'removeDimension', dimensionId: 'd1' })
    store.undo()
    expect(store.document?.dimensions).toEqual([updated])
    store.undo()
    expect(store.document?.dimensions).toEqual([dimension])
  })

  it('setUnderlay import, move and remove each undo and redo exactly', async () => {
    const store = await loadedStore()
    const imported = makeUnderlay()
    const moved = makeUnderlay({
      transform: { origin: { x: 25, y: 40 }, rotation_deg: 0, scale: 1 },
    })

    store.mutate({ type: 'setUnderlay', underlay: imported })
    store.mutate({ type: 'setUnderlay', underlay: moved })
    store.mutate({ type: 'setUnderlay', underlay: null })
    expect(store.document?.underlay).toBeNull()

    store.undo()
    expect(store.document?.underlay).toEqual(moved)
    store.undo()
    expect(store.document?.underlay).toEqual(imported)
    store.undo()
    expect(store.document?.underlay).toBeNull()
    expect(store.canUndo).toBe(false)

    store.redo()
    expect(store.document?.underlay).toEqual(imported)
    store.redo()
    expect(store.document?.underlay).toEqual(moved)
  })

  it('undoing a remove restores the element at its original index', async () => {
    const store = await loadedStore(
      makeDocument({
        labels: [makeLabel({ id: 'a' }), makeLabel({ id: 'b' }), makeLabel({ id: 'c' })],
      }),
    )

    store.mutate({ type: 'removeLabel', labelId: 'b' })
    store.undo()
    expect(store.document?.labels.map((label) => label.id)).toEqual(['a', 'b', 'c'])
  })

  it('ignores mutations whose target element does not exist', async () => {
    const store = await loadedStore()
    store.mutate({ type: 'updateOpening', openingId: 'ghost', opening: makeOpening() })
    store.mutate({ type: 'removeStairs', stairsId: 'ghost' })
    store.mutate({ type: 'removeDimension', dimensionId: 'ghost' })
    expect(store.canUndo).toBe(false)
  })

  it('removing a wall cascades to its openings in ONE undo step', async () => {
    const wallA = makeWall({ id: 'a' })
    const wallB = makeWall({
      id: 'b',
      vertices: [
        { x: 0, y: 100 },
        { x: 120, y: 100 },
      ],
    })
    const openings = [
      makeOpening({ id: 'o1', wall_id: 'a', t: 30 }),
      makeOpening({ id: 'o2', wall_id: 'a', t: 90 }),
      makeOpening({ id: 'o3', wall_id: 'b' }),
    ]
    const store = await loadedStore(makeDocument({ walls: [wallA, wallB], openings }))

    store.mutate({ type: 'removeWall', wallId: 'a' })
    expect(store.document?.walls.map((wall) => wall.id)).toEqual(['b'])
    expect(store.document?.openings.map((opening) => opening.id)).toEqual(['o3'])

    store.undo()
    expect(store.document?.walls.map((wall) => wall.id)).toEqual(['a', 'b'])
    expect(store.document?.openings.map((opening) => opening.id)).toEqual(['o1', 'o2', 'o3'])
    expect(store.canUndo).toBe(false)

    store.redo()
    expect(store.document?.openings.map((opening) => opening.id)).toEqual(['o3'])
  })

  it('deleteSelection handles a selected opening whose selected wall cascades too', async () => {
    const store = await loadedStore(
      makeDocument({
        walls: [makeWall({ id: 'a' })],
        openings: [makeOpening({ id: 'o1', wall_id: 'a' })],
        stairs: [makeStairs({ id: 's1' })],
        labels: [makeLabel({ id: 'l1' })],
        dimensions: [makeDimension({ id: 'd1' })],
      }),
    )
    store.select([
      { kind: 'wall', id: 'a' },
      { kind: 'opening', id: 'o1' },
      { kind: 'stairs', id: 's1' },
      { kind: 'label', id: 'l1' },
      { kind: 'dimension', id: 'd1' },
    ])

    store.deleteSelection()
    expect(store.document?.walls).toEqual([])
    expect(store.document?.openings).toEqual([])
    expect(store.document?.stairs).toEqual([])
    expect(store.document?.labels).toEqual([])
    expect(store.document?.dimensions).toEqual([])
    expect(store.selection.size).toBe(0)

    store.undo()
    expect(store.document?.walls).toHaveLength(1)
    expect(store.document?.openings).toHaveLength(1)
    expect(store.document?.stairs).toHaveLength(1)
    expect(store.document?.labels).toHaveLength(1)
    expect(store.document?.dimensions).toHaveLength(1)
    expect(store.canUndo).toBe(false)
  })

  it('prunes selections of removed openings, stairs, labels and dimensions', async () => {
    const store = await loadedStore(
      makeDocument({
        walls: [makeWall()],
        openings: [makeOpening({ id: 'o1' })],
        stairs: [makeStairs({ id: 's1' })],
      }),
    )
    store.select([
      { kind: 'opening', id: 'o1' },
      { kind: 'stairs', id: 's1' },
    ])

    store.mutate({ type: 'removeOpening', openingId: 'o1' })
    expect(store.selectedOpeningIds.size).toBe(0)
    expect(store.selectedStairsIds).toEqual(new Set(['s1']))
  })

  it('coalesces repeated element updates inside a transaction into one undo step', async () => {
    const store = await loadedStore(
      makeDocument({ walls: [makeWall()], openings: [makeOpening({ id: 'o1', t: 60 })] }),
    )

    store.beginTransaction()
    for (const t of [70, 80, 90]) {
      store.mutate({
        type: 'updateOpening',
        openingId: 'o1',
        opening: makeOpening({ id: 'o1', t }),
      })
    }
    store.commitTransaction()

    expect(store.document?.openings[0]?.t).toBe(90)
    store.undo()
    expect(store.document?.openings[0]?.t).toBe(60)
    expect(store.canUndo).toBe(false)
  })
})

describe('useEditorStore device commands', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function loadedStore(document = makeDocument()) {
    vi.mocked(getPlan).mockResolvedValue(makePlan({ document }))
    const store = useEditorStore()
    await store.loadPlan('plan-1')
    return store
  }

  it('add/update/removeDevice apply and their inverses undo exactly', async () => {
    const store = await loadedStore(makeDocument({ walls: [makeWall()] }))

    store.mutate({ type: 'addDevice', device: makeDevice({ id: 'd1', label: 'A' }) })
    expect(store.document?.devices.map((device) => device.id)).toEqual(['d1'])

    store.mutate({
      type: 'updateDevice',
      deviceId: 'd1',
      device: makeDevice({ id: 'd1', label: 'B' }),
    })
    expect(store.document?.devices[0]?.label).toBe('B')
    store.undo()
    expect(store.document?.devices[0]?.label).toBe('A')

    store.mutate({ type: 'removeDevice', deviceId: 'd1' })
    expect(store.document?.devices).toEqual([])
    store.undo()
    expect(store.document?.devices.map((device) => device.id)).toEqual(['d1'])
  })

  it('removing a wall cascades to its attached devices in ONE undo step', async () => {
    const store = await loadedStore(
      makeDocument({
        walls: [
          makeWall({ id: 'a' }),
          makeWall({
            id: 'b',
            vertices: [
              { x: 0, y: 100 },
              { x: 120, y: 100 },
            ],
          }),
        ],
        devices: [
          makeDevice({
            id: 'd1',
            attachment: { wall_id: 'a', segment_index: 0, t: 30, side: 'left' },
          }),
          makeDevice({
            id: 'd2',
            attachment: { wall_id: 'b', segment_index: 0, t: 30, side: 'left' },
          }),
          makeDevice({
            id: 'd3',
            type: 'ceiling_light',
            attachment: null,
            position: { x: 5, y: 5 },
          }),
        ],
      }),
    )

    store.mutate({ type: 'removeWall', wallId: 'a' })
    expect(store.document?.devices.map((device) => device.id)).toEqual(['d2', 'd3'])

    store.undo()
    expect(store.document?.devices.map((device) => device.id)).toEqual(['d1', 'd2', 'd3'])
    expect(store.document?.walls.map((wall) => wall.id)).toEqual(['a', 'b'])
    expect(store.canUndo).toBe(false)
  })

  it('copies and pastes selected devices offset by 12 inches as one undo step', async () => {
    const store = await loadedStore(
      makeDocument({
        walls: [makeWall({ id: 'a' })],
        devices: [
          makeDevice({
            id: 'd1',
            attachment: { wall_id: 'a', segment_index: 0, t: 40, side: 'left' },
          }),
          makeDevice({
            id: 'd2',
            type: 'ceiling_light',
            attachment: null,
            position: { x: 10, y: 20 },
          }),
        ],
      }),
    )
    store.select([
      { kind: 'device', id: 'd1' },
      { kind: 'device', id: 'd2' },
    ])

    store.copySelection()
    store.pasteClipboard()

    const devices = store.document?.devices ?? []
    expect(devices).toHaveLength(4)
    const attachedCopy = devices.find((device) => device.id !== 'd1' && device.attachment)
    const freeCopy = devices.find((device) => device.id !== 'd2' && device.position)
    expect(attachedCopy?.attachment?.t).toBe(52)
    expect(freeCopy?.position).toEqual({ x: 22, y: 32 })
    // The pasted copies become the selection.
    expect(store.selectedDeviceIds.size).toBe(2)

    store.undo()
    expect(store.document?.devices).toHaveLength(2)
    expect(store.canUndo).toBe(false)
  })

  it('duplicate offsets the selected devices in one undo step', async () => {
    const store = await loadedStore(
      makeDocument({
        devices: [
          makeDevice({
            id: 'd1',
            type: 'ceiling_light',
            attachment: null,
            position: { x: 0, y: 0 },
          }),
        ],
      }),
    )
    store.select([{ kind: 'device', id: 'd1' }])

    store.duplicateSelection()
    expect(store.document?.devices).toHaveLength(2)
    const copy = store.document?.devices.find((device) => device.id !== 'd1')
    expect(copy?.position).toEqual({ x: 12, y: 12 })

    store.undo()
    expect(store.document?.devices).toHaveLength(1)
  })

  it('clamps a pasted attached device to its host segment span', async () => {
    const store = await loadedStore(
      makeDocument({
        walls: [makeWall({ id: 'a' })],
        devices: [
          makeDevice({
            id: 'd1',
            attachment: { wall_id: 'a', segment_index: 0, t: 115, side: 'left' },
          }),
        ],
      }),
    )
    store.select([{ kind: 'device', id: 'd1' }])
    store.copySelection()
    store.pasteClipboard()

    const copy = store.document?.devices.find((device) => device.id !== 'd1')
    // Segment is 120" long; 115 + 12 clamps to 120.
    expect(copy?.attachment?.t).toBe(120)
  })
})

describe('useEditorStore circuit / wire / control-link commands', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function loadedStore(document = makeDocument()) {
    vi.mocked(getPlan).mockResolvedValue(makePlan({ document }))
    const store = useEditorStore()
    await store.loadPlan('plan-1')
    return store
  }

  it('add/update/removeCircuit apply and their inverses undo exactly', async () => {
    const store = await loadedStore()

    store.mutate({ type: 'addCircuit', circuit: makeCircuit({ id: 'c', name: 'A' }) })
    expect(store.document?.circuits.map((circuit) => circuit.id)).toEqual(['c'])

    store.mutate({
      type: 'updateCircuit',
      circuitId: 'c',
      circuit: makeCircuit({ id: 'c', name: 'B' }),
    })
    expect(store.document?.circuits[0]?.name).toBe('B')
    store.undo()
    expect(store.document?.circuits[0]?.name).toBe('A')

    store.mutate({ type: 'removeCircuit', circuitId: 'c' })
    expect(store.document?.circuits).toEqual([])
    store.undo()
    expect(store.document?.circuits.map((circuit) => circuit.id)).toEqual(['c'])
  })

  it('removing a circuit cascades to its wires in ONE undo step (spec C1)', async () => {
    const store = await loadedStore(
      makeDocument({
        circuits: [makeCircuit({ id: 'c' })],
        devices: [makeDevice({ id: 'p', type: 'panel' }), makeDevice({ id: 'o1' })],
        wires: [makeWire({ id: 'w1', circuit_id: 'c', from_device_id: 'p', to_device_id: 'o1' })],
      }),
    )

    store.mutate({ type: 'removeCircuit', circuitId: 'c' })
    expect(store.document?.circuits).toEqual([])
    expect(store.document?.wires).toEqual([])

    store.undo()
    expect(store.document?.circuits.map((circuit) => circuit.id)).toEqual(['c'])
    expect(store.document?.wires.map((wire) => wire.id)).toEqual(['w1'])
    expect(store.canUndo).toBe(false)
  })

  it('removing a device cascades to its wires and control links in ONE undo step (spec W5)', async () => {
    const store = await loadedStore(
      makeDocument({
        circuits: [makeCircuit({ id: 'c' })],
        devices: [
          makeDevice({ id: 'p', type: 'panel' }),
          makeDevice({ id: 'sw', type: 'switch' }),
          makeDevice({ id: 'l', type: 'ceiling_light' }),
        ],
        wires: [
          makeWire({ id: 'w1', circuit_id: 'c', from_device_id: 'p', to_device_id: 'l' }),
          makeWire({ id: 'w2', circuit_id: 'c', from_device_id: 'l', to_device_id: 'sw' }),
        ],
        control_links: [makeControlLink({ id: 'link-1', switch_id: 'sw', target_id: 'l' })],
      }),
    )

    // Removing the light drops both wires touching it and the link referencing it.
    store.mutate({ type: 'removeDevice', deviceId: 'l' })
    expect(store.document?.devices.map((device) => device.id)).toEqual(['p', 'sw'])
    expect(store.document?.wires).toEqual([])
    expect(store.document?.control_links).toEqual([])

    store.undo()
    expect(store.document?.devices.map((device) => device.id)).toEqual(['p', 'sw', 'l'])
    expect(store.document?.wires.map((wire) => wire.id)).toEqual(['w1', 'w2'])
    expect(store.document?.control_links.map((link) => link.id)).toEqual(['link-1'])
    expect(store.canUndo).toBe(false)
  })

  it('add/update/removeWire apply and their inverses undo exactly', async () => {
    const store = await loadedStore(
      makeDocument({
        circuits: [makeCircuit({ id: 'c' })],
        devices: [makeDevice({ id: 'p', type: 'panel' }), makeDevice({ id: 'o1' })],
      }),
    )
    const wire = makeWire({ id: 'w1', circuit_id: 'c', from_device_id: 'p', to_device_id: 'o1' })

    store.mutate({ type: 'addWire', wire })
    expect(store.document?.wires.map((w) => w.id)).toEqual(['w1'])

    store.mutate({
      type: 'updateWire',
      wireId: 'w1',
      wire: { ...wire, control_points: [{ x: 1, y: 1 }] },
    })
    expect(store.document?.wires[0]?.control_points).toHaveLength(1)
    store.undo()
    expect(store.document?.wires[0]?.control_points).toHaveLength(2)

    store.mutate({ type: 'removeWire', wireId: 'w1' })
    expect(store.document?.wires).toEqual([])
    store.undo()
    expect(store.document?.wires.map((w) => w.id)).toEqual(['w1'])
  })

  it('add/removeControlLink apply and their inverses undo exactly (spec D6)', async () => {
    const store = await loadedStore(
      makeDocument({
        devices: [makeDevice({ id: 'sw', type: 'switch' }), makeDevice({ id: 'l' })],
      }),
    )
    const link = makeControlLink({ id: 'link-1', switch_id: 'sw', target_id: 'l' })

    store.mutate({ type: 'addControlLink', link })
    expect(store.document?.control_links.map((l) => l.id)).toEqual(['link-1'])

    store.mutate({ type: 'removeControlLink', linkId: 'link-1' })
    expect(store.document?.control_links).toEqual([])
    store.undo()
    expect(store.document?.control_links.map((l) => l.id)).toEqual(['link-1'])
  })

  it('nextCircuitColor skips colours already in use (spec C2)', async () => {
    const store = await loadedStore(
      makeDocument({ circuits: [makeCircuit({ id: 'c', color: CIRCUIT_PALETTE[0] })] }),
    )
    expect(store.nextCircuitColor()).toBe(CIRCUIT_PALETTE[1])
  })

  it('toggleIsolatedCircuit isolates then clears, always setting the active circuit (spec C5)', async () => {
    const store = await loadedStore(makeDocument({ circuits: [makeCircuit({ id: 'c' })] }))

    store.toggleIsolatedCircuit('c')
    expect(store.isolatedCircuitId).toBe('c')
    expect(store.activeCircuitId).toBe('c')

    store.toggleIsolatedCircuit('c')
    expect(store.isolatedCircuitId).toBeNull()
    expect(store.activeCircuitId).toBe('c')
  })
})

describe('useEditorStore wall joints', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('adds a wall and its relations in one command, so one undo removes both', () => {
    const store = useEditorStore()
    store.document = makeDocument({ walls: [makeWall({ id: 'host' })] })
    const partition = makeWall({ id: 'partition' })
    const tee: Joint = {
      id: 'j',
      kind: 'tee',
      end: { wall_id: 'partition', end: 'start' },
      host: { wall_id: 'host', segment_index: 0 },
    }

    store.mutate({ type: 'addWall', wall: partition, joints: [tee] })
    expect(store.document?.joints).toEqual([tee])

    store.undo()
    expect(store.document?.walls.map((wall) => wall.id)).toEqual(['host'])
    expect(store.document?.joints).toEqual([])
  })

  it('splits a wall as one undo step, and redoes it', () => {
    const store = useEditorStore()
    const wall = makeWall({ id: 'w' })
    store.document = makeDocument({
      walls: [wall],
      devices: [
        makeDevice({
          id: 'outlet',
          attachment: { wall_id: 'w', segment_index: 0, t: 90, side: 'left' },
        }),
      ],
    })

    store.mutate({
      type: 'splitWall',
      wallId: 'w',
      at: { segment_index: 0, t: 40 },
      newWallId: 'w2',
    })
    expect(store.document?.walls.map((piece) => piece.id)).toEqual(['w', 'w2'])
    expect(store.document?.joints).toHaveLength(1)
    expect(store.document?.devices[0].attachment).toMatchObject({ wall_id: 'w2', t: 50 })

    store.undo()
    expect(store.document?.walls).toEqual([wall])
    expect(store.document?.joints).toEqual([])
    expect(store.document?.devices[0].attachment).toMatchObject({ wall_id: 'w', t: 90 })
    expect(store.canUndo).toBe(false)

    store.redo()
    expect(store.document?.walls.map((piece) => piece.id)).toEqual(['w', 'w2'])
  })

  it('records nothing when a join is refused', () => {
    const store = useEditorStore()
    store.document = makeDocument({
      walls: [
        makeWall({ id: 'a' }),
        makeWall({
          id: 'b',
          vertices: [
            { x: 0, y: 50 },
            { x: 9, y: 50 },
          ],
        }),
      ],
    })

    store.mutate({ type: 'joinWalls', wallId: 'a', otherWallId: 'b' })

    expect(store.document?.walls).toHaveLength(2)
    expect(store.canUndo).toBe(false)
  })

  it('drops the relations of a removed wall and restores them on undo', () => {
    const store = useEditorStore()
    const tee: Joint = {
      id: 'j',
      kind: 'tee',
      end: { wall_id: 'partition', end: 'start' },
      host: { wall_id: 'host', segment_index: 0 },
    }
    const unrelated: Joint = {
      id: 'other',
      kind: 'corner',
      ends: [
        { wall_id: 'host', end: 'end' },
        { wall_id: 'third', end: 'start' },
      ],
      rule: 'miter',
    }
    store.document = makeDocument({
      walls: [makeWall({ id: 'host' }), makeWall({ id: 'partition' }), makeWall({ id: 'third' })],
      joints: [tee, unrelated],
    })

    store.mutate({ type: 'removeWall', wallId: 'partition' })
    // A relation naming a wall that is gone would resolve to nothing.
    expect(store.document?.joints).toEqual([unrelated])

    store.undo()
    expect(store.document?.joints).toEqual([tee, unrelated])
    expect(store.document?.walls.map((wall) => wall.id)).toEqual(['host', 'partition', 'third'])
    expect(store.canUndo).toBe(false)

    store.redo()
    expect(store.document?.joints).toEqual([unrelated])
  })

  it('derives connectivity when a loaded plan has walls but no relations', async () => {
    // What a v7 document looks like after migration: the walls survive, the
    // connectivity does not, so the editor rebuilds it from geometry on open.
    const document = makeDocument({
      walls: [
        makeWall({
          id: 'east',
          vertices: [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
          ],
        }),
        makeWall({
          id: 'south',
          vertices: [
            { x: 100, y: 0 },
            { x: 100, y: 100 },
          ],
        }),
      ],
      joints: [],
    })
    vi.mocked(getPlan).mockResolvedValue(makePlan({ document }))
    const store = useEditorStore()

    await store.loadPlan('plan-1')

    expect(store.document?.joints).toHaveLength(1)
    expect(store.document?.joints[0].kind).toBe('corner')
  })

  it('leaves stored connectivity alone on open', async () => {
    const tee: Joint = {
      id: 'j',
      kind: 'tee',
      end: { wall_id: 'partition', end: 'start' },
      host: { wall_id: 'host', segment_index: 0 },
    }
    const document = makeDocument({ walls: [makeWall({ id: 'host' })], joints: [tee] })
    vi.mocked(getPlan).mockResolvedValue(makePlan({ document }))
    const store = useEditorStore()

    await store.loadPlan('plan-1')

    expect(store.document?.joints).toEqual([tee])
  })
  it('pulls a neighbour back into its relation and undoes both together', () => {
    const store = useEditorStore()
    store.document = makeDocument({
      walls: [
        makeWall({
          id: 'east',
          vertices: [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
          ],
        }),
        makeWall({
          id: 'south',
          vertices: [
            { x: 100, y: 0 },
            { x: 100, y: 100 },
          ],
        }),
      ],
      joints: [
        {
          id: 'j',
          kind: 'corner',
          ends: [
            { wall_id: 'east', end: 'end' },
            { wall_id: 'south', end: 'start' },
          ],
          rule: 'miter',
        },
      ],
    })

    store.mutate({
      type: 'updateWall',
      wallId: 'east',
      wall: {
        ...makeWall({ id: 'east' }),
        vertices: [
          { x: 0, y: 0 },
          { x: 140, y: 20 },
        ],
      },
    })

    // The corner holds: 'south' followed without the caller asking.
    const south = store.document?.walls.find((wall) => wall.id === 'south')
    expect(south?.vertices[0]).toEqual({ x: 140, y: 20 })
    expect(south?.vertices[1]).toEqual({ x: 100, y: 100 })

    // And it is one undo step, not two.
    store.undo()
    const restored = store.document?.walls ?? []
    expect(restored.find((wall) => wall.id === 'east')?.vertices[1]).toEqual({ x: 100, y: 0 })
    expect(restored.find((wall) => wall.id === 'south')?.vertices[0]).toEqual({ x: 100, y: 0 })
    expect(store.canUndo).toBe(false)
  })
  it('attaches a wall dragged onto another one, in the same undo step', () => {
    const store = useEditorStore()
    store.document = makeDocument({
      walls: [
        makeWall({
          id: 'host',
          thickness_in: 12,
          vertices: [
            { x: 0, y: 0 },
            { x: 0, y: 200 },
          ],
        }),
        makeWall({
          id: 'loose',
          vertices: [
            { x: 100, y: 100 },
            { x: 200, y: 100 },
          ],
        }),
      ],
      joints: [],
    })

    // A drag: transaction open, one mutation per pointer move, then commit.
    store.beginTransaction()
    store.mutate({
      type: 'updateWall',
      wallId: 'loose',
      wall: {
        ...makeWall({ id: 'loose' }),
        vertices: [
          { x: 50, y: 100 },
          { x: 200, y: 100 },
        ],
      },
    })
    store.mutate({
      type: 'updateWall',
      wallId: 'loose',
      wall: {
        ...makeWall({ id: 'loose' }),
        vertices: [
          { x: 6, y: 100 },
          { x: 200, y: 100 },
        ],
      },
    })
    store.commitTransaction()

    // Its end now sits on the host's surface, so the document says they are joined.
    expect(store.document?.joints).toHaveLength(1)
    expect(store.document?.joints[0].kind).toBe('tee')

    store.undo()
    expect(store.document?.joints).toEqual([])
    expect(store.canUndo).toBe(false)
  })

  it('keeps nothing in the undo step of what followed an edit and came back', () => {
    const store = useEditorStore()
    const wallFrom = (id: string, a: Point, b: Point): Wall => makeWall({ id, vertices: [a, b] })
    const top = wallFrom('top', { x: 0, y: 0 }, { x: 100, y: 0 })
    const right = wallFrom('right', { x: 100, y: 0 }, { x: 100, y: 100 })
    const attachedTo = (id: string) => ({
      position: null,
      attachment: { wall_id: id, segment_index: 0, t: 30, side: 'left' as const },
    })
    store.document = makeDocument({
      walls: [top, right],
      joints: deriveJoints([top, right]),
      devices: [
        makeDevice({ id: 'a', ...attachedTo('top') }),
        makeDevice({ id: 'b', ...attachedTo('right') }),
      ],
      circuits: [makeCircuit()],
      wires: [makeWire({ from_device_id: 'a', to_device_id: 'b' })],
    })
    const before = store.document

    store.beginTransaction()
    const pulled = wallFrom('right', { x: 90, y: 40 }, { x: 100, y: 100 })
    store.mutate({ type: 'updateWall', wallId: 'right', wall: pulled })
    expect(store.document?.walls[0]).not.toEqual(top)
    expect(store.document?.wires).not.toEqual(before.wires)
    store.mutate({ type: 'updateWall', wallId: 'right', wall: right })
    store.commitTransaction()

    expect(store.document).toEqual(before)
    expect(store.canUndo).toBe(false)
  })

  it('does not record walls a drag merely passed over', () => {
    const store = useEditorStore()
    store.document = makeDocument({
      walls: [
        makeWall({
          id: 'host',
          thickness_in: 12,
          vertices: [
            { x: 0, y: 0 },
            { x: 0, y: 200 },
          ],
        }),
        makeWall({
          id: 'loose',
          vertices: [
            { x: 100, y: 100 },
            { x: 200, y: 100 },
          ],
        }),
      ],
      joints: [],
    })

    store.beginTransaction()
    // Passes through the host mid-drag...
    store.mutate({
      type: 'updateWall',
      wallId: 'loose',
      wall: {
        ...makeWall({ id: 'loose' }),
        vertices: [
          { x: 6, y: 100 },
          { x: 200, y: 100 },
        ],
      },
    })
    // ...and carries on past it.
    store.mutate({
      type: 'updateWall',
      wallId: 'loose',
      wall: {
        ...makeWall({ id: 'loose' }),
        vertices: [
          { x: 400, y: 100 },
          { x: 500, y: 100 },
        ],
      },
    })
    store.commitTransaction()

    expect(store.document?.joints).toEqual([])
  })
  it('makes a pre-v8 document honest on open, not just connected', async () => {
    // How v7 stored a T: the butting endpoint sat on the HOST's spine, 6" past
    // where the wall really ends on a 12" wall.
    const document = makeDocument({
      walls: [
        makeWall({
          id: 'host',
          thickness_in: 12,
          vertices: [
            { x: 0, y: 0 },
            { x: 0, y: 200 },
          ],
        }),
        makeWall({
          id: 'partition',
          vertices: [
            { x: 0, y: 100 },
            { x: 100, y: 100 },
          ],
        }),
      ],
      joints: [],
    })
    vi.mocked(getPlan).mockResolvedValue(makePlan({ document }))
    const store = useEditorStore()

    await store.loadPlan('plan-1')

    const partition = store.document?.walls.find((wall) => wall.id === 'partition')
    expect(partition?.vertices[0]).toEqual({ x: 6, y: 100 })
    expect(store.document?.joints.map((joint) => joint.kind)).toEqual(['tee'])
  })
})

describe('useEditorStore guide commands (S9)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  /** A guide parallel to the default wall's left surface, 12" out from it. */
  function surfaceGuide(overrides: Partial<SurfaceGuide> = {}): SurfaceGuide {
    return {
      id: 'g1',
      kind: 'surface',
      wall_id: 'a',
      segment_index: 0,
      side: 'left',
      offset_in: 12,
      ...overrides,
    }
  }

  it('add/update/removeGuide apply and their inverses undo exactly', () => {
    const store = useEditorStore()
    store.document = makeDocument()
    const guide: FreeGuide = { id: 'g1', kind: 'free', origin: { x: 10, y: 20 }, angle_deg: 45 }
    const updated: FreeGuide = { ...guide, angle_deg: 90 }

    store.mutate({ type: 'addGuide', guide })
    store.mutate({ type: 'updateGuide', guideId: 'g1', guide: updated })
    expect(store.document?.guides).toEqual([updated])

    store.mutate({ type: 'removeGuide', guideId: 'g1' })
    expect(store.document?.guides).toEqual([])

    store.undo()
    expect(store.document?.guides).toEqual([updated])
    store.undo()
    expect(store.document?.guides).toEqual([guide])
    store.undo()
    expect(store.document?.guides).toEqual([])
    expect(store.canUndo).toBe(false)

    store.redo()
    expect(store.document?.guides).toEqual([guide])
  })

  it('coalesces repeated guide updates inside a transaction into one undo step', () => {
    const store = useEditorStore()
    const guide: FreeGuide = { id: 'g1', kind: 'free', origin: { x: 0, y: 0 }, angle_deg: 0 }
    store.document = makeDocument({ guides: [guide] })

    store.beginTransaction()
    for (const angle_deg of [10, 20, 30]) {
      store.mutate({ type: 'updateGuide', guideId: 'g1', guide: { ...guide, angle_deg } })
    }
    store.commitTransaction()

    expect(store.document?.guides[0]?.kind === 'free' && store.document.guides[0].angle_deg).toBe(
      30,
    )
    store.undo()
    expect(store.document?.guides).toEqual([guide])
    expect(store.canUndo).toBe(false)
  })

  it('resolves every guide to its world line, keyed on the document version', () => {
    const store = useEditorStore()
    store.document = makeDocument({ walls: [makeWall({ id: 'a' })], guides: [surfaceGuide()] })

    // The default wall is 3.5" thick on its centre line, so its left surface is
    // at y = -1.75 and a 12" offset puts the guide at y = -13.75.
    expect(store.guideLines).toEqual([
      { guideId: 'g1', point: { x: 0, y: -13.75 }, dir: { x: 1, y: 0 } },
    ])

    store.mutate({
      type: 'updateWall',
      wallId: 'a',
      wall: makeWall({ id: 'a', thickness_in: 12 }),
    })
    expect(store.guideLines).toEqual([
      { guideId: 'g1', point: { x: 0, y: -18 }, dir: { x: 1, y: 0 } },
    ])
  })

  it('removing a wall degrades its anchored guides to free guides on the same line', () => {
    const store = useEditorStore()
    store.document = makeDocument({
      walls: [makeWall({ id: 'a' }), makeWall({ id: 'b' })],
      guides: [surfaceGuide(), surfaceGuide({ id: 'g2', wall_id: 'b' })],
    })
    const before = store.guideLines

    store.mutate({ type: 'removeWall', wallId: 'a' })

    // The guide survives the wall it was measured from, on exactly the line it
    // already occupied, and stops naming a wall the document no longer holds.
    expect(store.document?.guides[0]).toEqual({
      id: 'g1',
      kind: 'free',
      origin: { x: 0, y: -13.75 },
      angle_deg: 0,
    })
    expect(store.guideLines).toEqual(before)
    // The guide on the surviving wall keeps its anchor.
    expect(store.document?.guides[1]).toEqual(surfaceGuide({ id: 'g2', wall_id: 'b' }))

    store.undo()
    expect(store.document?.walls.map((wall) => wall.id)).toEqual(['a', 'b'])
    expect(store.document?.guides[0]).toEqual(surfaceGuide())
    expect(store.canUndo).toBe(false)
  })

  it('degrades a point guide to the resolved corner it hangs from', () => {
    const store = useEditorStore()
    const guide: PointGuide = {
      id: 'g1',
      kind: 'point',
      anchor: { wall_id: 'a', end: 'end' },
      angle_deg: 90,
    }
    store.document = makeDocument({ walls: [makeWall({ id: 'a' })], guides: [guide] })
    const before = store.guideLines

    store.mutate({ type: 'removeWall', wallId: 'a' })

    const degraded = store.document?.guides[0]
    expect(degraded?.kind).toBe('free')
    expect(degraded?.kind === 'free' && degraded.origin).toEqual({ x: 120, y: 0 })
    expect(degraded?.kind === 'free' && degraded.angle_deg).toBeCloseTo(90)
    expect(store.guideLines[0]?.point).toEqual(before[0]?.point)
    expect(store.guideLines[0]?.dir.x).toBeCloseTo(before[0]?.dir.x ?? NaN)
    expect(store.guideLines[0]?.dir.y).toBeCloseTo(before[0]?.dir.y ?? NaN)
  })

  it('leaves a guide whose anchor is already broken untouched instead of failing', () => {
    const store = useEditorStore()
    const orphan = surfaceGuide({ id: 'g-orphan', wall_id: 'gone' })
    store.document = makeDocument({
      walls: [makeWall({ id: 'a' })],
      guides: [orphan, surfaceGuide()],
    })

    store.mutate({ type: 'removeWall', wallId: 'gone' })
    expect(store.document?.guides).toEqual([orphan, surfaceGuide()])
    expect(store.canUndo).toBe(false)

    store.mutate({ type: 'removeWall', wallId: 'a' })
    expect(store.document?.guides[0]).toEqual(orphan)
  })
})

describe('useEditorStore wires follow their devices (spec W3)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  const ORIGINAL_CONTROLS: Point[] = [
    { x: 40, y: -18 },
    { x: 80, y: -18 },
  ]

  /** Two free devices 120" apart on the x axis, joined by one curved wire. */
  function freeDevicesDocument(): PlanDocument {
    return makeDocument({
      circuits: [makeCircuit({ id: 'c' })],
      devices: [
        makeDevice({ id: 'a', type: 'panel', attachment: null, position: { x: 0, y: 0 } }),
        makeDevice({ id: 'b', attachment: null, position: { x: 120, y: 0 } }),
      ],
      wires: [
        makeWire({
          id: 'w',
          circuit_id: 'c',
          from_device_id: 'a',
          to_device_id: 'b',
          control_points: ORIGINAL_CONTROLS,
        }),
      ],
    })
  }

  /**
   * A point expressed in the frame of the wire's live endpoints: (0, 0) at the
   * source, (1, 0) at the target. Proportional movement keeps these constant.
   */
  function inWireFrame(document: PlanDocument | null, point: Point): Point {
    const wire = document?.wires[0]
    const devices = document?.devices ?? []
    const walls = document?.walls ?? []
    const from = wireEndpoint(
      devices.find((device) => device.id === wire?.from_device_id),
      walls,
    )
    const to = wireEndpoint(
      devices.find((device) => device.id === wire?.to_device_id),
      walls,
    )
    if (!from || !to) throw new Error('unresolved wire endpoint')
    const span = { x: to.x - from.x, y: to.y - from.y }
    const rel = { x: point.x - from.x, y: point.y - from.y }
    const norm = span.x * span.x + span.y * span.y
    return {
      x: (rel.x * span.x + rel.y * span.y) / norm,
      y: (rel.y * span.x - rel.x * span.y) / norm,
    }
  }

  function wireFrameOf(document: PlanDocument | null): Point[] {
    return (document?.wires[0]?.control_points ?? []).map((point) => inWireFrame(document, point))
  }

  function expectPointsClose(actual: readonly Point[], expected: readonly Point[]): void {
    expect(actual).toHaveLength(expected.length)
    actual.forEach((point, index) => {
      expect(point.x).toBeCloseTo(expected[index].x, 6)
      expect(point.y).toBeCloseTo(expected[index].y, 6)
    })
  }

  function moveDevice(store: ReturnType<typeof useEditorStore>, id: string, position: Point) {
    const device = store.document?.devices.find((candidate) => candidate.id === id)
    if (!device) throw new Error(`no device ${id}`)
    store.mutate({ type: 'updateDevice', deviceId: id, device: { ...device, position } })
  }

  it('reshapes the wire in the same undo step as the device drag that caused it', () => {
    const store = useEditorStore()
    store.document = freeDevicesDocument()

    store.beginTransaction()
    moveDevice(store, 'b', { x: 100, y: 40 })
    moveDevice(store, 'b', { x: 60, y: 90 })
    moveDevice(store, 'b', { x: 0, y: 240 })
    store.commitTransaction()

    expectPointsClose(store.document?.wires[0]?.control_points ?? [], [
      { x: 36, y: 80 },
      { x: 36, y: 160 },
    ])

    store.undo()
    expect(store.document?.devices[1]?.position).toEqual({ x: 120, y: 0 })
    expect(store.document?.wires[0]?.control_points).toEqual(ORIGINAL_CONTROLS)
    expect(store.canUndo).toBe(false)

    store.redo()
    expectPointsClose(store.document?.wires[0]?.control_points ?? [], [
      { x: 36, y: 80 },
      { x: 36, y: 160 },
    ])
  })

  it('recovers the shape after a drag passes the device over the other end', () => {
    const store = useEditorStore()
    store.document = freeDevicesDocument()
    const frame = wireFrameOf(store.document)

    store.beginTransaction()
    moveDevice(store, 'b', { x: 0, y: 0 })
    moveDevice(store, 'b', { x: 50, y: 50 })
    store.commitTransaction()

    expectPointsClose(wireFrameOf(store.document), frame)
  })

  it('translates the wire when both its devices move together', () => {
    const store = useEditorStore()
    store.document = freeDevicesDocument()

    store.beginTransaction()
    moveDevice(store, 'a', { x: 10, y: 5 })
    moveDevice(store, 'b', { x: 130, y: 5 })
    store.commitTransaction()

    expectPointsClose(store.document?.wires[0]?.control_points ?? [], [
      { x: 50, y: -13 },
      { x: 90, y: -13 },
    ])
  })

  it('keeps a hand-moved handle and reshapes from it on the next device move', () => {
    const store = useEditorStore()
    store.document = freeDevicesDocument()
    const wire = store.document.wires[0]

    store.beginTransaction()
    store.mutate({
      type: 'updateWire',
      wireId: 'w',
      wire: {
        ...wire,
        control_points: [
          { x: 40, y: -60 },
          { x: 80, y: -18 },
        ],
      },
    })
    store.commitTransaction()
    expect(store.document?.wires[0]?.control_points[0]).toEqual({ x: 40, y: -60 })

    moveDevice(store, 'a', { x: 10, y: 0 })
    moveDevice(store, 'b', { x: 130, y: 0 })

    expectPointsClose(store.document?.wires[0]?.control_points ?? [], [
      { x: 50, y: -60 },
      { x: 90, y: -18 },
    ])
  })
})

describe('useEditorStore deleting wired devices (W5)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function wiredStore() {
    const document = makeDocument({
      circuits: [makeCircuit()],
      devices: ['a', 'mid', 'b'].map((id, i) =>
        makeDevice({ id, attachment: null, position: { x: i * 50, y: 0 } }),
      ),
      wires: [
        makeWire({ id: 'w1', from_device_id: 'a', to_device_id: 'mid' }),
        makeWire({ id: 'w2', from_device_id: 'mid', to_device_id: 'b' }),
      ],
    })
    vi.mocked(getPlan).mockResolvedValue(makePlan({ document }))
    const store = useEditorStore()
    await store.loadPlan('plan-1')
    store.select([{ kind: 'device', id: 'mid' }])
    return store
  }

  it('holds the delete back for a choice when the device has wires', async () => {
    const store = await wiredStore()

    store.deleteSelection()

    expect(store.wireChoiceNeeded).toBe(true)
    expect(store.document?.devices).toHaveLength(3)
    store.cancelWireChoice()
    expect(store.wireChoiceNeeded).toBe(false)
  })

  it('reconnects the wires and undoes the whole delete in one step', async () => {
    const store = await wiredStore()

    store.deleteSelection('reconnect')

    expect(store.wireChoiceNeeded).toBe(false)
    expect(store.document?.wires.map((w) => [w.from_device_id, w.to_device_id])).toEqual([
      ['a', 'b'],
    ])
    store.undo()
    expect(store.document?.wires.map((w) => w.id)).toEqual(['w1', 'w2'])
    expect(store.document?.devices).toHaveLength(3)
    expect(store.canUndo).toBe(false)
  })

  it('deletes the wires when asked to', async () => {
    const store = await wiredStore()

    store.deleteSelection('delete')

    expect(store.document?.wires).toEqual([])
  })

  it('deletes a device without wires at once', async () => {
    const store = await wiredStore()
    store.select([
      { kind: 'device', id: 'a' },
      { kind: 'device', id: 'b' },
      { kind: 'device', id: 'mid' },
    ])
    store.deleteSelection('delete')
    store.undo()
    store.select([{ kind: 'device', id: 'mid' }])
    store.deleteSelection('delete')
    store.select([{ kind: 'device', id: 'a' }])

    store.deleteSelection()

    expect(store.wireChoiceNeeded).toBe(false)
    expect(store.document?.devices.map((d) => d.id)).toEqual(['b'])
  })
})

describe('useEditorStore deleting walls that carry wired devices (W5)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  /** A run a - on-1 - free - on-2 - b, where on-1 and on-2 sit on two walls end to end. */
  async function wiredWallsStore() {
    const free = (id: string, x: number) =>
      makeDevice({ id, attachment: null, position: { x, y: 50 } })
    const document = makeDocument({
      circuits: [makeCircuit()],
      walls: [
        makeWall({ id: 'wall-1' }),
        makeWall({
          id: 'wall-2',
          vertices: [
            { x: 120, y: 0 },
            { x: 240, y: 0 },
          ],
        }),
        makeWall({
          id: 'bare',
          vertices: [
            { x: 0, y: 300 },
            { x: 120, y: 300 },
          ],
        }),
      ],
      devices: [
        free('a', 0),
        makeDevice({ id: 'on-1' }),
        free('free', 120),
        makeDevice({
          id: 'on-2',
          attachment: { wall_id: 'wall-2', segment_index: 0, t: 60, side: 'left' },
        }),
        free('b', 240),
      ],
      wires: [
        makeWire({ id: 'w1', from_device_id: 'a', to_device_id: 'on-1' }),
        makeWire({ id: 'w2', from_device_id: 'on-1', to_device_id: 'free' }),
        makeWire({ id: 'w3', from_device_id: 'free', to_device_id: 'on-2' }),
        makeWire({ id: 'w4', from_device_id: 'on-2', to_device_id: 'b' }),
      ],
    })
    vi.mocked(getPlan).mockResolvedValue(makePlan({ document }))
    const store = useEditorStore()
    await store.loadPlan('plan-1')
    return store
  }

  function wirePairs(store: ReturnType<typeof useEditorStore>) {
    return store.document?.wires.map((w) => [w.from_device_id, w.to_device_id])
  }

  it('holds the delete back, counting the devices and wires that would go', async () => {
    const store = await wiredWallsStore()
    store.select([
      { kind: 'wall', id: 'wall-1' },
      { kind: 'device', id: 'on-1' },
      { kind: 'device', id: 'free' },
    ])

    store.deleteSelection()

    expect(store.wireChoiceNeeded).toBe(true)
    expect(store.wiresAtRiskCount).toBe(3)
    expect(store.devicesAtRiskCount).toBe(2)
    expect(store.document?.walls).toHaveLength(3)
    store.cancelWireChoice()
    expect(store.wireChoiceNeeded).toBe(false)
    expect(store.document?.walls).toHaveLength(3)
    expect(store.canUndo).toBe(false)
  })

  it('drops the pending choice when the selection changes', async () => {
    const store = await wiredWallsStore()
    store.select([{ kind: 'wall', id: 'wall-1' }])
    store.deleteSelection()

    store.select([{ kind: 'wall', id: 'wall-2' }])

    expect(store.wireChoiceNeeded).toBe(false)
  })

  it('bridges across selected devices and devices of deleted walls as one undo step', async () => {
    const store = await wiredWallsStore()
    const before = store.document
    store.select([
      { kind: 'wall', id: 'wall-1' },
      { kind: 'wall', id: 'wall-2' },
      { kind: 'device', id: 'free' },
    ])

    store.deleteSelection('reconnect')

    expect(store.document?.walls.map((wall) => wall.id)).toEqual(['bare'])
    expect(store.document?.devices.map((device) => device.id)).toEqual(['a', 'b'])
    expect(wirePairs(store)).toEqual([['a', 'b']])
    store.undo()
    expect(store.document).toEqual(before)
    expect(store.canUndo).toBe(false)
  })

  it('deletes the wires when asked to', async () => {
    const store = await wiredWallsStore()
    store.select([{ kind: 'wall', id: 'wall-1' }])

    store.deleteSelection('delete')

    expect(wirePairs(store)).toEqual([
      ['free', 'on-2'],
      ['on-2', 'b'],
    ])
  })

  it('deletes a wall without wired devices at once', async () => {
    const store = await wiredWallsStore()
    store.select([{ kind: 'wall', id: 'bare' }])

    store.deleteSelection()

    expect(store.wireChoiceNeeded).toBe(false)
    expect(store.document?.walls.map((wall) => wall.id)).toEqual(['wall-1', 'wall-2'])
  })

  it('joins two walls without asking, keeping their devices and wires', async () => {
    const store = await wiredWallsStore()

    store.mutate({ type: 'joinWalls', wallId: 'wall-1', otherWallId: 'wall-2' })

    expect(store.document?.walls.map((wall) => wall.id)).toEqual(['wall-1', 'bare'])
    expect(store.wireChoiceNeeded).toBe(false)
    expect(store.document?.devices).toHaveLength(5)
    expect(store.document?.wires.map((wire) => wire.id)).toEqual(['w1', 'w2', 'w3', 'w4'])
  })
})

describe('useEditorStore dimension anchors (S8)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 4 })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('resolves anchored dimension ends live, for the canvas and the selection alike (spec S8)', () => {
    const store = useEditorStore()
    store.document = makeDocument({
      walls: [makeWall({ id: 'a' })],
      dimensions: [
        makeDimension({
          id: 'd1',
          anchor2: { kind: 'vertex', wall_id: 'a', vertex_index: 1 },
        }),
      ],
    })
    store.select([{ kind: 'dimension', id: 'd1' }])

    store.mutate({
      type: 'updateWall',
      wallId: 'a',
      wall: makeWall({
        id: 'a',
        vertices: [
          { x: 0, y: 0 },
          { x: 180, y: 0 },
        ],
      }),
    })

    expect(store.resolvedDimensions.map((dimension) => dimension.p2)).toEqual([{ x: 180, y: 0 }])
    expect(store.selectedDimensions.map((dimension) => dimension.p2)).toEqual([{ x: 180, y: 0 }])
  })
})

describe('useEditorStore clamped attachments (spec §4.2)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('follows edits and undo, and is not recomputed by a pan, zoom or selection (spec E5)', async () => {
    vi.mocked(getPlan).mockResolvedValue(
      makePlan({ document: makeDocument({ walls: [makeWall()], devices: [makeDevice()] }) }),
    )
    const store = useEditorStore()
    await store.loadPlan('plan-1')
    expect(store.clampedAttachments).toEqual([])

    const shortWall = makeWall({
      vertices: [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
      ],
    })
    store.mutate({ type: 'updateWall', wallId: 'wall-1', wall: shortWall })
    const found = store.clampedAttachments
    expect(found).toHaveLength(1)

    store.mutate({ type: 'setViewport', viewport: { center: { x: 9, y: 9 }, zoom: 2 } })
    store.select([{ kind: 'device', id: 'device-1' }])
    expect(store.clampedAttachments).toBe(found)

    store.undo()
    expect(store.clampedAttachments).toEqual([])
  })
})

describe('useEditorStore outside changes', () => {
  /** What another client (the plan CLI, another tab) saved over revision 3. */
  const outside = makePlan({
    revision: 4,
    document: makeDocument({ walls: [makeWall({ id: 'from-outside' })] }),
  })

  beforeEach(async () => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.mocked(getPlan).mockResolvedValueOnce(makePlan()).mockResolvedValue(outside)
    vi.mocked(savePlanDocument).mockResolvedValue({ revision: 5 })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function openPlan(): Promise<ReturnType<typeof useEditorStore>> {
    const store = useEditorStore()
    await store.loadPlan('plan-1')
    return store
  }

  it('shows what another client saved when nothing here is unsaved', async () => {
    const store = await openPlan()
    vi.mocked(getPlanRevision).mockResolvedValue(4)

    await store.checkForOutsideChange()

    expect(store.document?.walls.map((wall) => wall.id)).toEqual(['from-outside'])
    expect(store.revision).toBe(4)
    expect(store.outsideChange).toBe('reloaded')
  })

  it('leaves the plan alone while the revision is its own, or older from a check its save overtook', async () => {
    const store = await openPlan()

    vi.mocked(getPlanRevision).mockResolvedValueOnce(3).mockResolvedValueOnce(2)
    await store.checkForOutsideChange()
    await store.checkForOutsideChange()

    expect(getPlan).toHaveBeenCalledTimes(1)
    expect(store.outsideChange).toBe('none')
  })

  it('holds unsaved edits and stops saving, rather than dropping or overwriting', async () => {
    const store = await openPlan()
    store.mutate({ type: 'addWall', wall: makeWall({ id: 'mine' }) })
    vi.mocked(getPlanRevision).mockResolvedValue(4)

    await store.checkForOutsideChange()
    await vi.advanceTimersByTimeAsync(5000)

    expect(store.outsideChange).toBe('conflict')
    expect(store.document?.walls.map((wall) => wall.id)).toEqual(['mine'])
    expect(savePlanDocument).not.toHaveBeenCalled()
  })

  it('keeps the edits made here on request, saving them over the outside version', async () => {
    const store = await openPlan()
    store.mutate({ type: 'addWall', wall: makeWall({ id: 'mine' }) })
    vi.mocked(getPlanRevision).mockResolvedValue(4)
    await store.checkForOutsideChange()

    await store.resolveOutsideChange('keep')

    expect(savePlanDocument).toHaveBeenCalledWith('plan-1', {
      revision: 4,
      document: makeDocument({ walls: [makeWall({ id: 'mine' })] }),
    })
    expect(store.revision).toBe(5)
    expect(store.outsideChange).toBe('none')
  })

  it('loads the outside version on request, discarding the edits made here', async () => {
    const store = await openPlan()
    store.mutate({ type: 'addWall', wall: makeWall({ id: 'mine' }) })
    vi.mocked(getPlanRevision).mockResolvedValue(4)
    await store.checkForOutsideChange()

    await store.resolveOutsideChange('load')
    await vi.advanceTimersByTimeAsync(5000)

    expect(store.document?.walls.map((wall) => wall.id)).toEqual(['from-outside'])
    expect(store.canUndo).toBe(false)
    expect(store.outsideChange).toBe('none')
    expect(savePlanDocument).not.toHaveBeenCalled()
  })
})
