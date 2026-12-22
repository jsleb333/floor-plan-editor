import { mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { describe, expect, it } from 'vitest'

import EditorStatusBar from '@/components/editor/EditorStatusBar.vue'

function mountStatusBar(
  warningCount?: number,
  deviceSize = { size: 1, canIncrease: true, canDecrease: true },
  clampedCount?: number,
): VueWrapper {
  return mount(EditorStatusBar, {
    global: { plugins: [createPinia()] },
    props: {
      cursor: null,
      zoomPercent: 100,
      snapGrid: true,
      snapAngle: true,
      snapWalls: true,
      scrollMode: 'auto' as const,
      wallReference: null,
      inputBuffer: '',
      inputLabel: 'Typed length',
      notice: null,
      activeCircuitName: null,
      activeCircuitColor: null,
      warningCount,
      clampedCount,
      deviceSize: deviceSize.size,
      canIncreaseDeviceSize: deviceSize.canIncrease,
      canDecreaseDeviceSize: deviceSize.canDecrease,
    },
  })
}

function warningIndicator(wrapper: VueWrapper): DOMWrapper<Element> | undefined {
  return wrapper
    .findAll('button')
    .find((button) => button.attributes('aria-label')?.includes('over 80%'))
}

function deviceSizeButton(wrapper: VueWrapper, label: string): DOMWrapper<Element> {
  const button = wrapper.findAll('button').find((b) => b.attributes('aria-label') === label)
  if (!button) throw new Error(`no button labelled ${label}`)
  return button
}

describe('EditorStatusBar', () => {
  it('stays quiet while no circuit is over 80% (spec C4/§6.1)', () => {
    expect(warningIndicator(mountStatusBar(0))).toBeUndefined()
    expect(warningIndicator(mountStatusBar())).toBeUndefined()
  })

  it('shows the loaded-circuit count once any circuit warns', () => {
    const indicator = warningIndicator(mountStatusBar(3))

    expect(indicator?.text()).toBe('3')
    expect(indicator?.attributes('aria-label')).toBe('3 circuits over 80%')
  })

  it('emits open-circuits when the indicator is clicked', async () => {
    const wrapper = mountStatusBar(1)

    await warningIndicator(wrapper)?.trigger('click')

    expect(wrapper.emitted('open-circuits')).toHaveLength(1)
  })

  it('counts the elements their wall no longer fits, and only then (spec §4.2/§6.1)', async () => {
    const indicator = (wrapper: VueWrapper) =>
      wrapper
        .findAll('button')
        .find((button) => button.attributes('aria-label')?.includes('wall segment'))
    expect(indicator(mountStatusBar(1))).toBeUndefined()
    expect(indicator(mountStatusBar(1, undefined, 0))).toBeUndefined()

    const wrapper = mountStatusBar(0, undefined, 2)
    expect(indicator(wrapper)?.text()).toBe('2')
    expect(indicator(wrapper)?.attributes('aria-label')).toBe(
      '2 elements no longer fit their wall segment',
    )
    await indicator(wrapper)?.trigger('click')

    expect(wrapper.emitted('open-clamped')).toHaveLength(1)
    expect(wrapper.emitted('open-circuits')).toBeUndefined()
  })

  it('shows the device symbol size and emits a step or reset for each control', async () => {
    const wrapper = mountStatusBar(0, { size: 1.5, canIncrease: true, canDecrease: true })

    await deviceSizeButton(wrapper, 'Smaller device symbols').trigger('click')
    await deviceSizeButton(wrapper, 'Larger device symbols').trigger('click')
    const value = deviceSizeButton(wrapper, 'Device symbol size 150%, click to reset')
    await value.trigger('click')

    expect(value.text()).toBe('150%')
    expect(wrapper.emitted('decrease-device-size')).toHaveLength(1)
    expect(wrapper.emitted('increase-device-size')).toHaveLength(1)
    expect(wrapper.emitted('reset-device-size')).toHaveLength(1)
  })

  it('disables the step that would leave the device size range', () => {
    const wrapper = mountStatusBar(0, { size: 3, canIncrease: false, canDecrease: true })

    expect(deviceSizeButton(wrapper, 'Larger device symbols').attributes('disabled')).toBeDefined()
    expect(
      deviceSizeButton(wrapper, 'Smaller device symbols').attributes('disabled'),
    ).toBeUndefined()
  })
})
