import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import OutsideChangeNotice from '@/components/editor/OutsideChangeNotice.vue'

function button(wrapper: VueWrapper, text: string) {
  const found = wrapper.findAll('button').find((candidate) => candidate.text().includes(text))
  if (!found) throw new Error(`button "${text}" not found`)
  return found
}

describe('OutsideChangeNotice', () => {
  it('shows nothing while there is no outside change and no error', () => {
    const wrapper = mount(OutsideChangeNotice, {
      props: { state: 'none', busy: false, error: null },
    })

    expect(wrapper.text()).toBe('')
  })

  it('asks which version wins a conflict, and emits the choice', async () => {
    const wrapper = mount(OutsideChangeNotice, {
      props: { state: 'conflict', busy: false, error: null },
    })

    await button(wrapper, 'Load the other version').trigger('click')
    await button(wrapper, 'Keep mine').trigger('click')

    expect(wrapper.text()).toContain('Nothing is saved until you choose')
    expect(wrapper.emitted('load')).toHaveLength(1)
    expect(wrapper.emitted('keep')).toHaveLength(1)
  })

  it('blocks a second choice while one is being applied, and shows why one failed', () => {
    const wrapper = mount(OutsideChangeNotice, {
      props: { state: 'conflict', busy: true, error: 'Server unreachable' },
    })

    expect(button(wrapper, 'Keep mine').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('Server unreachable')
  })

  it('tells that the plan was updated and that undo starts over', () => {
    const wrapper = mount(OutsideChangeNotice, {
      props: { state: 'reloaded', busy: false, error: null },
    })

    expect(wrapper.text()).toContain('updated from outside')
    expect(wrapper.text()).toContain('undo history starts over')
  })

  it('says, quietly, when it cannot check for outside changes, and why on hover', () => {
    const wrapper = mount(OutsideChangeNotice, {
      props: { state: 'none', busy: false, error: 'Server unreachable' },
    })

    const status = wrapper.get('[role="status"]')
    expect(status.text()).toContain('outside changes unchecked')
    expect(status.attributes('title')).toBe(
      'Cannot check for changes saved outside the editor: Server unreachable',
    )
  })
})
