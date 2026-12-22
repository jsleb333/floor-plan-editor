import { parseArgs } from 'node:util'

import { ApiError, setApiBaseUrl } from '@/api/client'

import {
  addCircuitCommand,
  addDeviceCommand,
  addOpeningCommand,
  addWallCommand,
  addWireCommand,
} from './commands/add'
import { applyCommandBatch } from './commands/apply'
import type { CommandContext } from './commands/context'
import { createPlanCommand } from './commands/create'
import { listPlansCommand } from './commands/list'
import { DEFAULT_RENDER_WIDTH_PX, renderPlan } from './commands/render'
import { showPlan } from './commands/show'
import { validatePlanCommand } from './commands/validate'
import { CliError, EXIT_FAILURE, EXIT_OK } from './io'
import type { CliIo } from './io'
import { stringOption } from './options'

/** The backend `poe api` serves, under its `/api` prefix. */
export const DEFAULT_API_URL = 'http://127.0.0.1:47825/api'

const USAGE = `Usage: plan <command> [arguments] [options]

A plan is a backend plan (its id, a unique id prefix, or its exact name) or a
plan file ending in .json, in the editor's JSON export format. Lengths are in
inches; points are written x,y with y growing down the screen.

Reading:
  list                                List the plans on the backend.
  show <plan>                         Every element with its id.
  validate <plan>                     The circuit and wall-attachment checks
                                      the editor runs.
  render <plan> --out <file>          The editor's export as .svg, or as .png.
      --width <px>                    PNG width (default ${DEFAULT_RENDER_WIDTH_PX}).
      --no-structure                  Leave the walls, openings and stairs out.
      --no-devices                    Leave the devices out; wires stay.
      --no-legend                     Leave the legend out.

Editing (each is one transaction under the editor's rules, then saved):
  create <name>                       Create an empty plan and print its id.
      --description <text>            Its description (backend only).
      --out <file.json>               Write a new plan file instead.
  apply <plan> <commands.json | -> --base <file>
                                      Apply a batch of editor commands. <file> is
                                      the plan the batch was written against (save
                                      \`show <plan> --json\` first); the batch is
                                      refused if what it edits or builds on has
                                      changed since. An --inverse-out file carries
                                      its own base.
      --force                         Apply without checking against a base.
  wall add <plan> --points "x,y x,y ..."
      [--closed] [--thickness <in>] [--reference center|left|right] [--color #rrggbb]
  opening add <plan> --kind door|window --wall <id> --at <in>
      [--segment <n>] [--width <in>] [--style <style>] [--hinge left|right]
      [--swing inside|outside|left|right]
  device add <plan> --type <type> (--wall <id> --at <in> | --position x,y)
      [--segment <n>] [--side inside|outside|left|right] [--label <text>] [--load <W>]
  circuit add <plan> [--name <text>] [--breaker <A>] [--voltage 120|240]
      [--kind power|data|low_voltage] [--color #rrggbb]
  wire add <plan> (--from <device> --to <device> | --chain <a,b,c,...>)
      [--circuit <id|name>]

  --at is where an element's centre sits, in inches from the start vertex of
  its wall segment. left and right are relative to the wall's drawing
  direction; inside and outside only apply to closed walls (\`show\` says
  which side is which). The add commands also take --id <id>.

Options for every edit:
  --dry-run                           Report what would change; save nothing.
  --inverse-out <file>                Write the batch that undoes this one.

Options:
  --json                              Machine-readable output.
  --api <url>                         The API root (default ${DEFAULT_API_URL}).
  --help                              This text.`

type CommandHandler = (context: CommandContext) => Promise<number>

const COMMANDS: Record<string, CommandHandler> = {
  list: listPlansCommand,
  create: createPlanCommand,
  show: showPlan,
  validate: validatePlanCommand,
  apply: applyCommandBatch,
  render: renderPlan,
  wall: addWallCommand,
  opening: addOpeningCommand,
  device: addDeviceCommand,
  circuit: addCircuitCommand,
  wire: addWireCommand,
}

const STRING_OPTIONS = [
  'inverse-out',
  'base',
  'out',
  'description',
  'width',
  'points',
  'thickness',
  'reference',
  'color',
  'id',
  'wall',
  'segment',
  'at',
  'kind',
  'style',
  'hinge',
  'swing',
  'side',
  'type',
  'position',
  'label',
  'load',
  'name',
  'breaker',
  'voltage',
  'circuit',
  'from',
  'to',
  'chain',
] as const

/**
 * Runs one CLI invocation and resolves to its exit status. Errors the user can
 * act on are printed as one message; anything else keeps its stack.
 *
 * @param argv The arguments after the program name.
 * @param io Where output goes and stdin comes from.
 */
export async function run(argv: readonly string[], io: CliIo): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      allowNegative: true,
      options: {
        ...Object.fromEntries(STRING_OPTIONS.map((name) => [name, { type: 'string' as const }])),
        json: { type: 'boolean', default: false },
        'dry-run': { type: 'boolean', default: false },
        force: { type: 'boolean', default: false },
        closed: { type: 'boolean', default: false },
        structure: { type: 'boolean', default: true },
        devices: { type: 'boolean', default: true },
        legend: { type: 'boolean', default: true },
        help: { type: 'boolean', default: false },
        api: { type: 'string', default: DEFAULT_API_URL },
      },
    })
  } catch (error) {
    io.err(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`)
    return EXIT_FAILURE
  }
  const { values, positionals } = parsed
  const [name, ...rest] = positionals
  if (values.help || name === undefined) {
    io.out(USAGE)
    return values.help ? EXIT_OK : EXIT_FAILURE
  }
  const handler = COMMANDS[name]
  if (!handler) {
    io.err(`Unknown command "${name}".\n\n${USAGE}`)
    return EXIT_FAILURE
  }
  setApiBaseUrl(values.api)
  const context: CommandContext = {
    positionals: rest,
    io,
    values,
    json: values.json,
    dryRun: values['dry-run'],
    inverseOut: stringOption(values, 'inverse-out'),
    out: stringOption(values, 'out'),
    description: stringOption(values, 'description'),
  }
  try {
    return await handler(context)
  } catch (error) {
    io.err(describeFailure(error, values.api))
    return EXIT_FAILURE
  }
}

function describeFailure(error: unknown, apiUrl: string): string {
  if (error instanceof CliError) return error.message
  if (error instanceof ApiError) {
    return `The API refused the request (${error.status}): ${error.detail}`
  }
  if (error instanceof TypeError && error.message === 'fetch failed') {
    return `Cannot reach the API at ${apiUrl}. Is the backend running (\`poe api\`)?`
  }
  return error instanceof Error ? (error.stack ?? error.message) : String(error)
}
