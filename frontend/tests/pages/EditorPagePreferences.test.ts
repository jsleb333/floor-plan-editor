import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import ViewportCanvas from '@/components/editor/ViewportCanvas.vue'
import EditorPage from '@/pages/EditorPage.vue'
import { getPlan } from '@/persistence/plans'
import { useEditorStore } from '@/stores/editor'
import { usePreferencesStore } from '@/stores/preferences'
import { makeDocument, makePlan, makeWall } from '../helpers/planFactory'

vi.mock('@/persistence/plans')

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
  return { wrapper, store: useEditorStore(), preferences: usePreferencesStore() }
}

describe('EditorPage app preferences (spec §5.9 tier 1)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.clearAllMocks()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    )
    vi.mocked(getPlan).mockResolvedValue(
      makePlan({ document: makeDocument({ walls: [makeWall({ id: 'w1' })] }) }),
    )
  })

  it('draws and snaps to the same grid size, whatever it is set to', async () => {
    const { wrapper, store, preferences } = await mountEditor()
    preferences.gridSizeIn = 6
    await flushPromises()
    const canvas = wrapper.findComponent(ViewportCanvas)
    expect(canvas.get('pattern#grid-minor').attributes('width')).toBe('6')

    await wrapper.get('[aria-label="Stairs (S)"]').trigger('click')
    canvas.vm.$emit('canvas-press', { x: 200, y: 302.5 }, { shift: false, alt: false })
    canvas.vm.$emit('canvas-release', { x: 290, y: 302.5 })
    await flushPromises()

    expect(store.document?.stairs[0]).toMatchObject({ origin: { x: 198, y: 300 }, length_in: 90 })
    wrapper.unmount()
  })
})
