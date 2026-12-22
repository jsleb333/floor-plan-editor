import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import ExportDialog from '@/components/editor/ExportDialog.vue'
import { downloadBlob } from '@/export/download'
import { usePreferencesStore } from '@/stores/preferences'
import { makeDevice, makeDimension, makeDocument, makeWall } from '../helpers/planFactory'

vi.mock('@/export/download')

function readText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
}

describe('ExportDialog', () => {
  beforeEach(() => {
    window.localStorage.clear()
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('exports dimensions at the app-wide precision the canvas shows them at (spec §5.9)', async () => {
    usePreferencesStore().displayPrecisionIn = 1
    const wrapper = mount(ExportDialog, {
      props: {
        planName: 'Basement',
        document: makeDocument({ dimensions: [makeDimension({ p2: { x: 120.375, y: 0 } })] }),
        circuits: [],
        underlayImageSize: null,
        visibleCircuitIds: [],
      },
      global: { stubs: { teleport: true } },
    })

    const exportButton = wrapper.findAll('button').find((button) => button.text() === 'Export')
    await exportButton?.trigger('click')
    await flushPromises()

    const svg = await readText(vi.mocked(downloadBlob).mock.calls[0][0])
    expect(svg).toContain('>10&apos;0&quot;</text>')
  })

  it('X4: exports the structure and the devices unless their box is unticked', async () => {
    async function exportWithout(...labels: string[]): Promise<string> {
      vi.clearAllMocks()
      const wrapper = mount(ExportDialog, {
        props: {
          planName: 'Basement',
          document: makeDocument({ walls: [makeWall()], devices: [makeDevice()] }),
          circuits: [],
          underlayImageSize: null,
          visibleCircuitIds: [],
        },
        global: { stubs: { teleport: true } },
      })
      for (const text of labels) {
        const label = wrapper.findAll('label').find((candidate) => candidate.text() === text)
        if (!label) throw new Error(`no "${text}" checkbox`)
        await label.find('input').setValue(false)
      }
      const exportButton = wrapper.findAll('button').find((button) => button.text() === 'Export')
      await exportButton?.trigger('click')
      await flushPromises()
      return readText(vi.mocked(downloadBlob).mock.calls[0][0])
    }

    const all = await exportWithout()
    const noStructure = await exportWithout('Include structure')
    const noDevices = await exportWithout('Include devices')

    expect(all).toContain('<g id="structure">')
    expect(all).toContain('<g id="devices">')
    expect(noStructure).not.toContain('<g id="structure">')
    expect(noStructure).toContain('<g id="devices">')
    expect(noDevices).toContain('<g id="structure">')
    expect(noDevices).not.toContain('<g id="devices">')
  })
})
