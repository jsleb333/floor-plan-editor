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

  it('says the plan is not saved while autosave is held, instead of "saved"', () => {
    const wrapper = mount(EditorTopBar, {
      global: { stubs: { RouterLink: true } },
      props: {
        planName: 'Basement',
        saveState: 'idle' as const,
        saveError: null,
        savePaused: true,
        zoomPercent: 100,
        canUndo: false,
        canRedo: false,
      },
      slots: { default: '<p>changed outside the editor</p>' },
    })

    expect(wrapper.text()).toContain('not saved')
    expect(wrapper.text()).not.toMatch(/(?<!not )saved/)
    expect(wrapper.get('header').text()).toContain('changed outside the editor')
  })
})
