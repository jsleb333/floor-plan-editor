import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { getPlan } from '@/persistence/plans'
import EditorPage from '@/pages/EditorPage.vue'
import { useEditorStore } from '@/stores/editor'
import { makeDocument, makeLabel, makePlan } from '../helpers/planFactory'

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
  return { wrapper, store: useEditorStore() }
}

function press(key: string): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

describe('EditorPage Delete key', () => {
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
    vi.mocked(getPlan).mockResolvedValue(
      makePlan({ document: makeDocument({ labels: [makeLabel({ id: 'label-1' })] }) }),
    )
  })

  it.each(['Delete', 'Backspace'])(
    'removes the selection with %s while the wall tool is armed',
    async (key) => {
      const { wrapper, store } = await mountEditor()
      store.select([{ kind: 'label', id: 'label-1' }])

      press(key)
      await flushPromises()

      expect(store.document?.labels).toHaveLength(0)
      wrapper.unmount()
    },
  )

  it('does nothing when nothing is selected', async () => {
    const { wrapper, store } = await mountEditor()

    press('Delete')
    await flushPromises()

    expect(store.document?.labels).toHaveLength(1)
    wrapper.unmount()
  })
})
