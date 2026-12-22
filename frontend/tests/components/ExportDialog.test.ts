import { flushPromises, mount } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import ExportDialog from '@/components/editor/ExportDialog.vue'
import { downloadBlob } from '@/export/download'
import { pngPixelSize, renderPlanPng } from '@/export/pngExport'
import { planViewBox } from '@/export/svgExport'
import { usePreferencesStore } from '@/stores/preferences'
import type { PlanDocument } from '@/types/plan'
import {
  makeDevice,
  makeDimension,
  makeDocument,
  makeUnderlay,
  makeWall,
} from '../helpers/planFactory'

vi.mock('@/export/download')
vi.mock('@/export/pngExport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/export/pngExport')>()),
  renderPlanPng: vi.fn(() => Promise.resolve(new Blob())),
}))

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

describe('ExportDialog PNG scale (spec X3)', () => {
  const plan = makeDocument({ walls: [makeWall()], devices: [makeDevice()] })

  beforeEach(() => {
    window.localStorage.clear()
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  async function mountPng(
    document: PlanDocument = plan,
    underlayImageSize: { width: number; height: number } | null = null,
  ): Promise<VueWrapper> {
    const wrapper = mount(ExportDialog, {
      props: {
        planName: 'Basement',
        document,
        circuits: [],
        underlayImageSize,
        visibleCircuitIds: [],
      },
      global: { stubs: { teleport: true } },
    })
    await buttonOf(wrapper, 'png').trigger('click')
    return wrapper
  }

  function buttonOf(wrapper: VueWrapper, text: string): DOMWrapper<Element> {
    const button = wrapper.findAll('button').find((candidate) => candidate.text() === text)
    if (!button) throw new Error(`no "${text}" button`)
    return button
  }

  function scaleField(wrapper: VueWrapper): DOMWrapper<Element> {
    return wrapper.find('input[aria-label="Custom scale in pixels per foot"]')
  }

  function checkedPresets(wrapper: VueWrapper): string[] {
    return wrapper
      .find('[aria-label="Raster scale"]')
      .findAll('[aria-checked="true"]')
      .map((preset) => preset.text())
  }

  function sizeText(document: PlanDocument, includeLegend: boolean, scale: number): string {
    const box = planViewBox(document, { includeLegend })
    const { width, height } = pngPixelSize(box.width, box.height, scale)
    return `${width} × ${height} px`
  }

  it('exports at a preset scale', async () => {
    const wrapper = await mountPng()
    expect(checkedPresets(wrapper)).toEqual(['24'])

    await buttonOf(wrapper, '48').trigger('click')
    await buttonOf(wrapper, 'Export').trigger('click')
    await flushPromises()

    expect(vi.mocked(renderPlanPng).mock.calls[0][1].pixelsPerFoot).toBe(48)
  })

  it('exports at a typed scale, with no preset checked', async () => {
    const wrapper = await mountPng()

    await scaleField(wrapper).setValue('37.5')
    expect(checkedPresets(wrapper)).toEqual([])
    await buttonOf(wrapper, 'Export').trigger('click')
    await flushPromises()

    expect(vi.mocked(renderPlanPng).mock.calls[0][1].pixelsPerFoot).toBe(37.5)
  })

  it('goes back to a preset when one is clicked after typing', async () => {
    const wrapper = await mountPng()

    await scaleField(wrapper).setValue('100')
    await buttonOf(wrapper, '12').trigger('click')

    expect(checkedPresets(wrapper)).toEqual(['12'])
    expect((scaleField(wrapper).element as HTMLInputElement).value).toBe('')
  })

  it('shows the size of the exported image, legend included', async () => {
    const wrapper = await mountPng()
    expect(wrapper.text()).toContain(sizeText(plan, true, 24))

    await scaleField(wrapper).setValue('30')
    expect(wrapper.text()).toContain(sizeText(plan, true, 30))

    const legend = wrapper.findAll('label').find((label) => label.text() === 'Include legend')
    await legend?.find('input').setValue(false)
    expect(sizeText(plan, false, 30)).not.toBe(sizeText(plan, true, 30))
    expect(wrapper.text()).toContain(sizeText(plan, false, 30))
  })

  it('counts the underlay in the size once it is included', async () => {
    const document = makeDocument({ walls: [makeWall()], underlay: makeUnderlay() })
    const wrapper = await mountPng(document, { width: 2000, height: 1000 })
    const box = planViewBox(document, {
      includeLegend: true,
      includeUnderlay: true,
      underlay: { dataUri: '', pixelWidth: 2000, pixelHeight: 1000 },
    })
    const { width, height } = pngPixelSize(box.width, box.height, 24)
    expect(wrapper.text()).not.toContain(`${width} × ${height} px`)

    const underlayBox = wrapper
      .findAll('label')
      .find((label) => label.text() === 'Include underlay image')
    await underlayBox?.find('input').setValue(true)

    expect(wrapper.text()).toContain(`${width} × ${height} px`)
  })

  it('refuses an image over the cap before the click and names a scale that fits', async () => {
    const wrapper = await mountPng()

    await scaleField(wrapper).setValue('600')

    const message = wrapper.find('[role="alert"]').text()
    const largest = /largest scale that fits is ([\d.]+)/.exec(message)?.[1] ?? ''
    expect(buttonOf(wrapper, 'Export').attributes('disabled')).toBeDefined()

    await scaleField(wrapper).setValue(largest)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(buttonOf(wrapper, 'Export').attributes('disabled')).toBeUndefined()
  })

  it('refuses a scale that is not a number in bounds, for PNG only', async () => {
    const wrapper = await mountPng()

    await scaleField(wrapper).setValue('-5')
    expect(wrapper.find('[role="alert"]').text()).toContain('pixels per foot')
    expect(buttonOf(wrapper, 'Export').attributes('disabled')).toBeDefined()

    await buttonOf(wrapper, 'svg').trigger('click')
    expect(buttonOf(wrapper, 'Export').attributes('disabled')).toBeUndefined()
  })
})
