import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import ExportDialog from '@/components/editor/ExportDialog.vue'
import { downloadBlob } from '@/export/download'
import { usePreferencesStore } from '@/stores/preferences'
import { makeDimension, makeDocument } from '../helpers/planFactory'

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
})
