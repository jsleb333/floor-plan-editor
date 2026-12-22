import { describe, expect, it } from 'vitest'

import { checkAgainstBase } from '@/engine/baseCheck'
import type { BaseCheck } from '@/engine/baseCheck'
import type { EditorCommand } from '@/engine/commands'
import { applyBatch, replayCommands } from '@/engine/planEngine'
import type { PlanDocument } from '@/types/plan'

import { makeDevice, makeDocument, makeLabel, makeWall } from '../helpers/planFactory'

const FAR_WALL = makeWall({
  id: 'far-wall',
  vertices: [
    { x: 0, y: 400 },
    { x: 120, y: 400 },
  ],
})

/** Two walls far apart, an outlet on the first. */
function room(): PlanDocument {
  return makeDocument({
    walls: [makeWall(), FAR_WALL],
    devices: [makeDevice({ id: 'outlet' })],
    labels: [makeLabel({ id: 'title' })],
  })
}

function check(
  base: PlanDocument,
  current: PlanDocument,
  commands: readonly EditorCommand[],
): BaseCheck {
  return checkAgainstBase({
    base,
    baseResult: applyBatch(base, commands).document,
    current,
    currentResult: applyBatch(current, commands).document,
  })
}

const relabelOutlet: EditorCommand = {
  type: 'updateDevice',
  deviceId: 'outlet',
  device: makeDevice({ id: 'outlet', label: 'Counter' }),
}

describe('checkAgainstBase', () => {
  it('finds nothing when the plan is still the base', () => {
    expect(check(room(), room(), [relabelOutlet])).toEqual({ conflicts: [], changedSinceBase: 0 })
  })

  it('lets a batch through when only other elements changed since its base', () => {
    const current: PlanDocument = {
      ...room(),
      walls: [makeWall(), { ...FAR_WALL, thickness_in: 6 }],
      labels: [makeLabel({ id: 'title', text: 'Kitchen' })],
    }

    expect(check(room(), current, [relabelOutlet])).toEqual({
      conflicts: [],
      changedSinceBase: 2,
    })
  })

  it('refuses to overwrite an element edited since the base', () => {
    const current: PlanDocument = {
      ...room(),
      devices: [makeDevice({ id: 'outlet', notes: 'GFCI' })],
    }

    expect(check(room(), current, [relabelOutlet]).conflicts).toEqual([
      { part: 'devices', id: 'outlet', change: 'edited' },
    ])
  })

  it('refuses to edit an element removed since the base', () => {
    const current: PlanDocument = { ...room(), devices: [] }

    expect(check(room(), current, [relabelOutlet]).conflicts).toEqual([
      { part: 'devices', id: 'outlet', change: 'removed' },
    ])
  })

  it('refuses a rebuild whose cascade would delete what was added since the base', () => {
    // Removing a wall and adding it back looks harmless against the base, but
    // the removal takes every device on the wall, including ones added since.
    const current: PlanDocument = {
      ...room(),
      devices: [makeDevice({ id: 'outlet' }), makeDevice({ id: 'added-since' })],
    }
    const rebuild: EditorCommand[] = [
      { type: 'removeWall', wallId: 'wall-1' },
      { type: 'addWall', wall: makeWall() },
    ]

    expect(check(room(), current, rebuild).conflicts).toEqual([
      { part: 'devices', id: 'added-since', change: 'added' },
    ])
  })

  it('refuses a new element on a wall moved since the base, since it was placed for the old one', () => {
    const current: PlanDocument = {
      ...room(),
      walls: [
        makeWall({
          vertices: [
            { x: 0, y: 0 },
            { x: 60, y: 0 },
          ],
        }),
        FAR_WALL,
      ],
    }
    const addOutlet: EditorCommand = { type: 'addDevice', device: makeDevice({ id: 'new' }) }

    expect(check(room(), current, [addOutlet]).conflicts).toEqual([
      { part: 'walls', id: 'wall-1', change: 'edited' },
    ])
  })

  it('never counts the view as a change', () => {
    const current: PlanDocument = {
      ...room(),
      viewport: { center: { x: 50, y: 50 }, zoom: 3 },
      active_tool: 'wall',
    }
    const pan: EditorCommand = {
      type: 'setViewport',
      viewport: { center: { x: 0, y: 0 }, zoom: 2 },
    }

    expect(check(room(), current, [pan])).toEqual({ conflicts: [], changedSinceBase: 0 })
  })

  it('compares a setting as a whole', () => {
    const current: PlanDocument = { ...room(), thickness_presets_in: [8, 4, 3] }
    const presets: EditorCommand = { type: 'setThicknessPresets', presetsIn: [6, 4, 3.5] }

    expect(check(room(), current, [presets]).conflicts).toEqual([
      { part: 'thickness_presets_in', id: null, change: 'edited' },
    ])
  })

  it('refuses a replayed default load that would change a device placed since the base', () => {
    const base: PlanDocument = { ...room(), catalog_defaults: { outlet: 100 } }
    const current: PlanDocument = {
      ...base,
      devices: [...base.devices, makeDevice({ id: 'added', load_w: null })],
    }
    const undo: EditorCommand[] = [
      { type: 'setDeviceDefaultLoad', deviceType: 'outlet', loadW: null },
    ]

    const { conflicts } = checkAgainstBase({
      base,
      baseResult: replayCommands(base, undo).document,
      current,
      currentResult: replayCommands(current, undo).document,
    })

    expect(conflicts).toEqual([{ part: 'devices', id: 'added', change: 'added' }])
  })
})
