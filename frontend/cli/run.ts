import { parseArgs } from 'node:util'

import { ApiError, setApiBaseUrl } from '@/api/client'

import { applyCommandBatch } from './commands/apply'
import type { CommandContext } from './commands/context'
import { createPlanCommand } from './commands/create'
import { listPlansCommand } from './commands/list'
import { showPlan } from './commands/show'
import { validatePlanCommand } from './commands/validate'
import { CliError, EXIT_FAILURE, EXIT_OK } from './io'
import type { CliIo } from './io'

/** The backend `poe api` serves, under its `/api` prefix. */
export const DEFAULT_API_URL = 'http://127.0.0.1:47825/api'

const USAGE = `Usage: plan <command> [arguments] [options]

A plan is a backend plan (its id, a unique id prefix, or its exact name) or a
plan file ending in .json, in the editor's JSON export format.

Commands:
  list                                List the plans on the backend.
  create <name>                       Create an empty plan and print its id.
      --description <text>            Its description (backend only).
      --out <file.json>               Write a new plan file instead.
  show <plan>                         Every element with its id; lengths in inches.
  validate <plan>                     The circuit checks the editor runs.
  apply <plan> <commands.json | ->    Apply a batch of editor commands as one
                                      transaction, under the editor's rules.
      --dry-run                       Report what would change; save nothing.
      --inverse-out <file>            Write the batch that undoes this one.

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
}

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
      options: {
        json: { type: 'boolean', default: false },
        'dry-run': { type: 'boolean', default: false },
        'inverse-out': { type: 'string' },
        out: { type: 'string' },
        description: { type: 'string' },
        api: { type: 'string', default: DEFAULT_API_URL },
        help: { type: 'boolean', default: false },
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
    json: values.json,
    dryRun: values['dry-run'],
    inverseOut: values['inverse-out'] ?? null,
    out: values.out ?? null,
    description: values.description ?? null,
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
  if (error instanceof ApiError)
    return `The API refused the request (${error.status}): ${error.detail}`
  if (error instanceof TypeError && error.message === 'fetch failed') {
    return `Cannot reach the API at ${apiUrl}. Is the backend running (\`poe api\`)?`
  }
  return error instanceof Error ? (error.stack ?? error.message) : String(error)
}
