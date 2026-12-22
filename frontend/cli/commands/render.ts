import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { Resvg } from '@resvg/resvg-js'

import { buildPlanSvg } from '@/export/svgExport'

import { CliError, EXIT_OK } from '../io'
import { numberOption } from '../options'
import { storeFor } from '../planStore'
import type { CommandContext } from './context'

/**
 * The family resvg draws the export's generic `sans-serif` with. Arial ships
 * with Windows and macOS; on a machine without it labels fall back to whatever
 * sans-serif font the system has.
 */
const SANS_SERIF_FAMILY = 'Arial'

/** The width `render` rasterises a PNG to unless told otherwise. */
export const DEFAULT_RENDER_WIDTH_PX = 2000
const MAX_RENDER_WIDTH_PX = 16000

/**
 * `plan render <plan> --out <file.png | file.svg>`: the editor's SVG export of
 * the plan, written as is or rasterised to a PNG, so a reader without the
 * editor can look at the result.
 */
export async function renderPlan(context: CommandContext): Promise<number> {
  const [planRef] = context.positionals
  if (!planRef || context.out === null) {
    throw new CliError(
      'Usage: plan render <plan> --out <file.png | file.svg> [--width <px>] [--no-structure] [--no-devices] [--no-legend]',
    )
  }
  const target = path.resolve(context.out)
  const extension = path.extname(target).toLowerCase()
  if (extension !== '.png' && extension !== '.svg') {
    throw new CliError(`Render to a .png or .svg file, not ${path.basename(target)}.`)
  }
  const width = numberOption(context.values, 'width') ?? DEFAULT_RENDER_WIDTH_PX
  if (!Number.isInteger(width) || width < 1 || width > MAX_RENDER_WIDTH_PX) {
    throw new CliError(`--width must be a whole number of pixels from 1 to ${MAX_RENDER_WIDTH_PX}.`)
  }
  const plan = await storeFor(planRef).load(planRef)
  const svg = buildPlanSvg(plan.document, {
    includeStructure: context.values.structure !== false,
    includeDevices: context.values.devices !== false,
    includeLegend: context.values.legend !== false,
  })
  let size: string
  if (extension === '.svg') {
    await writeFile(target, svg, 'utf-8')
    size = `${svg.length} bytes`
  } else {
    const image = new Resvg(svg, {
      fitTo: { mode: 'width', value: width },
      font: {
        loadSystemFonts: true,
        defaultFontFamily: SANS_SERIF_FAMILY,
        sansSerifFamily: SANS_SERIF_FAMILY,
      },
    }).render()
    await writeFile(target, image.asPng())
    size = `${image.width} x ${image.height} px`
  }
  context.io.out(
    context.json ? JSON.stringify({ path: target, size }, null, 2) : `${target} (${size})`,
  )
  return EXIT_OK
}
