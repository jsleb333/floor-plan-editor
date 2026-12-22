import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import ViewportCanvas from '@/components/editor/ViewportCanvas.vue'
import EditorPage from '@/pages/EditorPage.vue'
import { getPlan } from '@/persistence/plans'
import type { Point } from '@/types/plan'
import { makeDocument, makePlan, makeWall } from '../helpers/planFactory'

vi.mock('@/persistence/plans')

const NO_MODIFIERS = { shift: false, alt: false, ctrl: false }

async function mountEditor() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/plans/:id', name: 'editor', component: EditorPage },
      { path: '/', name: 'plans', component: { template: '<div />' } },
    ],
  })
  await router.push('/plans/plan-1')
  await router.isReady()
  const wrapper = mount(EditorPage, {
    global: { plugins: [pinia, router] },
    attachTo: document.body,
  })
  await flushPromises()
  const canvas = wrapper.findComponent(ViewportCanvas)

  async function moveTo(point: Point): Promise<void> {
    canvas.vm.$emit('cursor-move', point)
    await flushPromises()
  }

  async function click(point: Point): Promise<void> {
    await moveTo(point)
    canvas.vm.$emit('canvas-press', point, NO_MODIFIERS)
    canvas.vm.$emit('canvas-release', point)
    await flushPromises()
  }

  /** What the status bar calls the text being typed, and that text. */
  function typedInput(): { label: string | undefined; text: string } | null {
    const echo = wrapper.find('footer [aria-label^="Typed "]')
    return echo.exists() ? { label: echo.attributes('aria-label'), text: echo.text() } : null
  }

  return { wrapper, canvas, moveTo, click, typedInput }
}

async function press(...keys: string[]): Promise<void> {
  for (const key of keys) {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    )
  }
  await flushPromises()
}

describe('EditorPage typed input echo (specs S2/S2a)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    )
    const host = makeWall({
      id: 'host',
      vertices: [
        { x: 0, y: 0 },
        { x: 120, y: 0 },
      ],
    })
    vi.mocked(getPlan).mockResolvedValue(makePlan({ document: makeDocument({ walls: [host] }) }))
  })

  it('names an offset for the first vertex of a wall on a host, then a length', async () => {
    const { wrapper, moveTo, click, typedInput } = await mountEditor()
    await press('w')
    await moveTo({ x: 40, y: 0 })
    await press('5')
    expect(typedInput()).toEqual({ label: 'Typed offset', text: '5 ⏎' })

    await press('Escape')
    await click({ x: 40, y: 80 })
    await moveTo({ x: 90, y: 80 })
    await press('7')
    expect(typedInput()).toEqual({ label: 'Typed length', text: '7 ⏎' })
    wrapper.unmount()
  })

  it('names a length for the active segment', async () => {
    const { wrapper, click, typedInput } = await mountEditor()
    await press('v')
    await click({ x: 60, y: 0 })
    await press('9')
    expect(typedInput()).toEqual({ label: 'Typed length', text: '9 ⏎' })
    wrapper.unmount()
  })

  it('names the width of a door', async () => {
    const { wrapper, moveTo, typedInput } = await mountEditor()
    await press('d')
    await moveTo({ x: 60, y: 0 })
    await press('3')
    expect(typedInput()).toEqual({ label: 'Typed width', text: '3 ⏎' })
    wrapper.unmount()
  })
})
