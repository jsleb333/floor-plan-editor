import { mount, type VueWrapper } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import WireDeleteChoice from '@/components/editor/WireDeleteChoice.vue'

async function click(wrapper: VueWrapper, text: string): Promise<void> {
  const button = wrapper.findAll('button').find((candidate) => candidate.text().includes(text))
  if (!button) throw new Error(`button "${text}" not found`)
  await button.trigger('click')
}

describe('WireDeleteChoice', () => {
  it('says how many wires are affected, singular and plural', () => {
    expect(
      mount(WireDeleteChoice, { props: { wallCount: 0, deviceCount: 1, wireCount: 1 } }).text(),
    ).toContain('1 wire is')
    expect(
      mount(WireDeleteChoice, { props: { wallCount: 0, deviceCount: 1, wireCount: 3 } }).text(),
    ).toContain('3 wires are')
  })

  it.each([
    [{ wallCount: 0, deviceCount: 1 }, 'Deleting 1 device:'],
    [{ wallCount: 1, deviceCount: 2 }, 'Deleting 1 wall and 2 devices:'],
    [{ wallCount: 2, deviceCount: 1 }, 'Deleting 2 walls and 1 device:'],
  ])('says what is being deleted (%j)', (counts, expected) => {
    const wrapper = mount(WireDeleteChoice, { props: { ...counts, wireCount: 1 } })

    expect(wrapper.text()).toContain(expected)
  })

  it('emits reconnect, delete-wires and cancel from its three actions', async () => {
    const wrapper = mount(WireDeleteChoice, {
      props: { wallCount: 0, deviceCount: 1, wireCount: 2 },
    })

    await click(wrapper, 'Reconnect wires')
    await click(wrapper, 'Delete wires')
    await click(wrapper, 'Cancel')

    expect(wrapper.emitted('reconnect')).toHaveLength(1)
    expect(wrapper.emitted('delete-wires')).toHaveLength(1)
    expect(wrapper.emitted('cancel')).toHaveLength(1)
  })
})
