import type { PlanDocument } from '@/types/plan'

import { editPlan } from '../editPlan'
import { CliError } from '../io'
import {
  listOption,
  numberOption,
  parsePoint,
  pointsOption,
  requiredString,
  stringOption,
} from '../options'
import {
  buildCircuit,
  buildDevice,
  buildOpening,
  buildWall,
  buildWires,
  parseFace,
} from '../shortcuts'
import type { Built } from '../shortcuts'
import type { CommandContext } from './context'

const ADD_ACTION = 'add'

/**
 * Runs `plan <noun> add <plan> [options]`: builds the elements from the loaded
 * plan and applies them through the same pipeline as `apply`.
 */
async function addShortcut(
  context: CommandContext,
  noun: string,
  usage: string,
  build: (document: PlanDocument) => Built,
): Promise<number> {
  const [action, planRef] = context.positionals
  if (action !== ADD_ACTION || !planRef)
    throw new CliError(`Usage: plan ${noun} add <plan> ${usage}`)
  return editPlan(context, planRef, (document) => {
    const built = build(document)
    return { batch: { commands: built.commands, primitive: false }, created: built.ids }
  })
}

function segmentOption(context: CommandContext): number {
  return numberOption(context.values, 'segment') ?? 0
}

function faceOption(context: CommandContext, name: string): ReturnType<typeof parseFace> | null {
  const value = stringOption(context.values, name)
  return value === null ? null : parseFace(value)
}

/** `plan wall add <plan> --points "x,y x,y ..."`: a wall, open or `--closed`. */
export function addWallCommand(context: CommandContext): Promise<number> {
  const { values } = context
  return addShortcut(
    context,
    'wall',
    '--points "x,y x,y ..." [--closed] [--thickness <in>] [--reference center|left|right]',
    (document) =>
      buildWall(document, {
        points: pointsOption(values, 'points'),
        closed: values.closed === true,
        thicknessIn: numberOption(values, 'thickness'),
        reference: stringOption(values, 'reference'),
        color: stringOption(values, 'color'),
        id: stringOption(values, 'id'),
      }),
  )
}

/** `plan opening add <plan> --kind door|window --wall <id> --at <in>`. */
export function addOpeningCommand(context: CommandContext): Promise<number> {
  const { values } = context
  return addShortcut(
    context,
    'opening',
    '--kind door|window --wall <id> [--segment <n>] --at <in> [--width <in>] [--swing inside|outside|left|right]',
    (document) =>
      buildOpening(document, {
        kind: requiredString(values, 'kind', 'as door or window'),
        wallId: requiredString(values, 'wall', 'with the id of the host wall'),
        segmentIndex: segmentOption(context),
        atIn:
          numberOption(values, 'at') ??
          failMissing('at', 'with the centre in inches along the segment'),
        widthIn: numberOption(values, 'width'),
        style: stringOption(values, 'style'),
        hinge: stringOption(values, 'hinge'),
        swing: faceOption(context, 'swing'),
        id: stringOption(values, 'id'),
      }),
  )
}

/** `plan device add <plan> --type <type> (--wall <id> --at <in> | --position x,y)`. */
export function addDeviceCommand(context: CommandContext): Promise<number> {
  const { values } = context
  const position = stringOption(values, 'position')
  return addShortcut(
    context,
    'device',
    '--type <type> (--wall <id> [--segment <n>] --at <in> [--side inside|outside|left|right] | --position x,y) [--label <text>] [--load <W>]',
    (document) =>
      buildDevice(document, {
        type: requiredString(values, 'type', 'with a device type, such as outlet'),
        wallId: stringOption(values, 'wall'),
        segmentIndex: segmentOption(context),
        atIn: numberOption(values, 'at'),
        side: faceOption(context, 'side'),
        position: position === null ? null : parsePoint(position, 'position'),
        label: stringOption(values, 'label'),
        loadW: numberOption(values, 'load'),
        id: stringOption(values, 'id'),
      }),
  )
}

/** `plan circuit add <plan> [--name <text>] [--breaker <A>] [--voltage 120|240] [--kind ...]`. */
export function addCircuitCommand(context: CommandContext): Promise<number> {
  const { values } = context
  return addShortcut(
    context,
    'circuit',
    '[--name <text>] [--breaker <A>] [--voltage 120|240] [--kind power|data|low_voltage] [--color #rrggbb]',
    (document) =>
      buildCircuit(document, {
        name: stringOption(values, 'name'),
        breakerA: numberOption(values, 'breaker'),
        voltageV: numberOption(values, 'voltage'),
        kind: stringOption(values, 'kind'),
        color: stringOption(values, 'color'),
        id: stringOption(values, 'id'),
      }),
  )
}

/** `plan wire add <plan> [--circuit <id|name>] (--from <id> --to <id> | --chain a,b,c)`. */
export function addWireCommand(context: CommandContext): Promise<number> {
  const { values } = context
  return addShortcut(
    context,
    'wire',
    '[--circuit <id|name>] (--from <device> --to <device> | --chain <a,b,c,...>)',
    (document) => {
      const chain = listOption(values, 'chain')
      const from = stringOption(values, 'from')
      const to = stringOption(values, 'to')
      if (chain.length > 0 && (from !== null || to !== null)) {
        throw new CliError('Give either --from and --to, or --chain, not both.')
      }
      const deviceIds = chain.length > 0 ? chain : [from, to].filter((id) => id !== null)
      return buildWires(document, { circuit: stringOption(values, 'circuit'), deviceIds })
    },
  )
}

function failMissing(name: string, purpose: string): never {
  throw new CliError(`Give --${name} ${purpose}.`)
}
