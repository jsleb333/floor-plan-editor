// @vitest-environment node
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { beforeEach, describe, expect, it } from 'vitest'

import { buildPlanSvg } from '@/export/svgExport'
import type { PlanDocument } from '@/types/plan'

import { writePlanFile } from '../../cli/planStore'
import { makeDevice, makeDocument, makeLabel, makeWall } from '../helpers/planFactory'
import { runCli, temporaryDirectory } from './helpers'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
/** Byte offset of the image width in a PNG: signature (8), chunk length (4), "IHDR" (4). */
const PNG_WIDTH_OFFSET = 16

function labelledRoom(): PlanDocument {
  return makeDocument({
    walls: [makeWall()],
    devices: [makeDevice()],
    labels: [makeLabel({ text: 'Kitchen', position: { x: 60, y: 40 } })],
  })
}

describe('plan render', () => {
  let directory: string
  let planFile: string

  beforeEach(async () => {
    directory = await temporaryDirectory()
    planFile = path.join(directory, 'room.json')
    await writePlanFile(planFile, 'Room', labelledRoom())
  })

  it('writes exactly the SVG the editor exports', async () => {
    const target = path.join(directory, 'room.svg')

    const outcome = await runCli(['render', planFile, '--out', target])

    expect(outcome.status).toBe(0)
    expect(await readFile(target, 'utf-8')).toBe(
      buildPlanSvg(labelledRoom(), { includeLegend: true }),
    )
  })

  it('leaves the legend out on request', async () => {
    const target = path.join(directory, 'room.svg')

    await runCli(['render', planFile, '--out', target, '--no-legend'])

    expect(await readFile(target, 'utf-8')).toBe(
      buildPlanSvg(labelledRoom(), { includeLegend: false }),
    )
  })

  it.each([
    ['--no-structure', { includeStructure: false }],
    ['--no-devices', { includeDevices: false }],
  ])('leaves a layer out on request: %s', async (flag, options) => {
    const target = path.join(directory, 'room.svg')

    const outcome = await runCli(['render', planFile, '--out', target, flag])

    expect(outcome.status).toBe(0)
    expect(await readFile(target, 'utf-8')).toBe(
      buildPlanSvg(labelledRoom(), { includeLegend: true, ...options }),
    )
  })

  it('rasterises a PNG at the requested width', async () => {
    const target = path.join(directory, 'room.png')

    const outcome = await runCli(['render', planFile, '--out', target, '--width', '640'])

    const png = await readFile(target)
    expect(outcome.status).toBe(0)
    expect(png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)).toBe(true)
    expect(png.readUInt32BE(PNG_WIDTH_OFFSET)).toBe(640)
    expect(outcome.stdout).toContain('640 x ')
  })

  it('refuses a format it cannot write, and a width that is not a pixel count', async () => {
    const jpeg = await runCli(['render', planFile, '--out', path.join(directory, 'room.jpg')])
    const width = await runCli([
      'render',
      planFile,
      '--out',
      path.join(directory, 'room.png'),
      '--width',
      'wide',
    ])

    expect(jpeg.status).toBe(1)
    expect(jpeg.stderr).toContain('.png or .svg')
    expect(width.status).toBe(1)
    expect(width.stderr).toContain('--width')
  })
})
