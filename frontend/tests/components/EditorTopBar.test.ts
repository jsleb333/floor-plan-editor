import { mount, type VueWrapper } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import EditorTopBar from '@/components/editor/EditorTopBar.vue'

function mountTopBar(history: { canUndo: boolean; canRedo: boolean }): VueWrapper {
  return mount(EditorTopBar, {
    global: { stubs: { RouterLink: true } },
    props: {
      planName: 'Basement',
      saveState: 'saved' as const,
      saveError: null,
      zoomPercent: 100,
      ...history,
    },
  })
}

describe('EditorTopBar', () => {
  it('offers undo and redo as buttons that emit when history allows (spec E3)', async () => {
    const wrapper = mountTopBar({ canUndo: true, canRedo: true })

    await wrapper.get('button[aria-label="Undo"]').trigger('click')
    await wrapper.get('button[aria-label="Redo"]').trigger('click')

    expect(wrapper.emitted('undo')).toHaveLength(1)
    expect(wrapper.emitted('redo')).toHaveLength(1)
  })

  it('disables undo and redo when there is nothing to step through', () => {
    const wrapper = mountTopBar({ canUndo: false, canRedo: false })

    expect(wrapper.get('button[aria-label="Undo"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('button[aria-label="Redo"]').attributes('disabled')).toBeDefined()
  })
})
