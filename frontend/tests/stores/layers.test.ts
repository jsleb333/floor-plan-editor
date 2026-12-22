import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { useLayersStore } from '@/stores/layers'

describe('useLayersStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('defaults every layer and every circuit axis to visible, with nothing registered', () => {
    const store = useLayersStore()

    expect(store.structureVisible).toBe(true)
    expect(store.devicesVisible).toBe(true)
    expect(store.annotationsVisible).toBe(true)
    expect(store.guidesVisible).toBe(true)
    expect(store.hiddenWireCircuitIds.size).toBe(0)
    expect(store.hiddenDeviceCircuitIds.size).toBe(0)
    // A circuit created after this point needs no registration to be visible.
    expect(store.isCircuitAxisVisible('brand-new', 'wires')).toBe(true)
    expect(store.isCircuitAxisVisible('brand-new', 'devices')).toBe(true)
  })

  it('hides wires and devices independently on the same circuit (spec C6)', () => {
    const store = useLayersStore()

    store.setCircuitAxisVisible('c1', 'wires', false)

    expect(store.isCircuitAxisVisible('c1', 'wires')).toBe(false)
    expect(store.isCircuitAxisVisible('c1', 'devices')).toBe(true)
    expect(store.hiddenWireCircuitIds).toEqual(new Set(['c1']))
    expect(store.hiddenDeviceCircuitIds.size).toBe(0)

    store.setCircuitAxisVisible('c1', 'devices', false)
    store.setCircuitAxisVisible('c1', 'wires', true)

    expect(store.isCircuitAxisVisible('c1', 'wires')).toBe(true)
    expect(store.isCircuitAxisVisible('c1', 'devices')).toBe(false)
  })

  it('keeps circuits independent of one another', () => {
    const store = useLayersStore()

    store.setCircuitAxisVisible('c1', 'devices', false)

    expect(store.isCircuitAxisVisible('c2', 'devices')).toBe(true)
  })

  it('toggles one axis back and forth without touching the other', () => {
    const store = useLayersStore()

    store.toggleCircuitAxis('c1', 'devices')
    expect(store.isCircuitAxisVisible('c1', 'devices')).toBe(false)
    expect(store.isCircuitAxisVisible('c1', 'wires')).toBe(true)

    store.toggleCircuitAxis('c1', 'devices')
    expect(store.isCircuitAxisVisible('c1', 'devices')).toBe(true)
    expect(store.hiddenDeviceCircuitIds.size).toBe(0)
  })

  it('replaces the hidden set on every change so watchers and computeds re-run', () => {
    const store = useLayersStore()
    const before = store.hiddenWireCircuitIds

    store.setCircuitAxisVisible('c1', 'wires', false)

    expect(store.hiddenWireCircuitIds).not.toBe(before)
  })

  it('defaults every layer to unlocked', () => {
    const store = useLayersStore()

    expect(store.structureLocked).toBe(false)
    expect(store.devicesLocked).toBe(false)
    expect(store.annotationsLocked).toBe(false)
    expect(store.guidesLocked).toBe(false)
  })

  it('treats a hidden or a locked layer as not editable, per element kind (spec E7)', () => {
    const store = useLayersStore()
    expect(store.isElementKindEditable('wall')).toBe(true)

    store.structureLocked = true
    expect(store.isLayerLocked('structure')).toBe(true)
    for (const kind of ['wall', 'opening', 'stairs']) {
      expect(store.isElementKindEditable(kind)).toBe(false)
    }
    expect(store.isElementKindEditable('device')).toBe(true)

    store.devicesVisible = false
    expect(store.isElementKindEditable('device')).toBe(false)
    expect(store.isElementKindEditable('wire')).toBe(false)
    expect(store.isLayerLocked('devices')).toBe(false)

    store.annotationsLocked = true
    store.guidesLocked = true
    expect(store.isElementKindEditable('label')).toBe(false)
    expect(store.isElementKindEditable('dimension')).toBe(false)
    expect(store.isElementKindEditable('guide')).toBe(false)
  })

  it('never gates the underlay, which keeps its own document flags', () => {
    const store = useLayersStore()
    store.structureLocked = true
    store.structureVisible = false

    expect(store.isElementKindEditable('underlay')).toBe(true)
  })

  it('refuses a placement tool only when the layer it writes to is locked', () => {
    const store = useLayersStore()
    store.structureLocked = true
    store.devicesLocked = true

    for (const tool of ['wall', 'door', 'window', 'stairs', 'device', 'wire']) {
      expect(store.isToolLocked(tool)).toBe(true)
    }
    for (const tool of ['label', 'dimension', 'measure', 'select', 'calibrate']) {
      expect(store.isToolLocked(tool)).toBe(false)
    }

    store.annotationsLocked = true
    store.guidesLocked = true
    expect(store.isToolLocked('label')).toBe(true)
    expect(store.isToolLocked('dimension')).toBe(true)
    expect(store.isToolLocked('measure')).toBe(true)
  })

  it('refuses nothing under a merely hidden layer', () => {
    const store = useLayersStore()
    store.structureVisible = false

    expect(store.isToolLocked('wall')).toBe(false)
  })
})
