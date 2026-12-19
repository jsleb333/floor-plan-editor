import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { editorCommandSchema } from '@/engine/commandSchema'
import type { EditorCommand } from '@/engine/commands'

import { editPlan } from '../editPlan'
import type { CommandBatch } from '../editPlan'
import { CliError } from '../io'
import type { CliIo } from '../io'
import type { CommandContext } from './context'

const STDIN_SOURCE = '-'

/**
 * `plan apply <plan> <commands.json | ->`: applies a batch of commands as one
 * transaction, under the same rules as the editor, then saves the plan. The
 * batch is read and validated before the plan is loaded.
 */
export async function applyCommandBatch(context: CommandContext): Promise<number> {
  const [planRef, source] = context.positionals
  if (!planRef || !source) {
    throw new CliError(
      'Usage: plan apply <plan> <commands.json | -> [--dry-run] [--inverse-out <file>]',
    )
  }
  const batch = parseBatch(await readSource(source, context.io), source)
  return editPlan(context, planRef, () => ({ batch, created: [] }))
}

async function readSource(source: string, io: CliIo): Promise<string> {
  if (source === STDIN_SOURCE) return io.readStdin()
  try {
    return await readFile(source, 'utf-8')
  } catch {
    throw new CliError(`Cannot read the command file ${path.resolve(source)}.`)
  }
}

/**
 * Reads a batch: a JSON array of commands, or `{ "commands": [...] }` with an
 * optional `"primitive": true`. Every command is validated before any applies.
 */
export function parseBatch(text: string, source: string): CommandBatch {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new CliError(`${source} is not valid JSON.`)
  }
  let items: unknown
  let primitive = false
  if (Array.isArray(raw)) {
    items = raw
  } else if (typeof raw === 'object' && raw !== null && 'commands' in raw) {
    items = raw.commands
    primitive = 'primitive' in raw && raw.primitive === true
  }
  if (!Array.isArray(items)) {
    throw new CliError(`${source} must hold an array of commands, or { "commands": [...] }.`)
  }
  const commands: EditorCommand[] = []
  const errors: string[] = []
  items.forEach((item: unknown, index) => {
    const parsed = editorCommandSchema.safeParse(item)
    if (parsed.success) {
      const repairs = silentRepairs(item, parsed.data, ['commands', index])
      if (repairs.length === 0) commands.push(parsed.data)
      errors.push(...repairs)
      return
    }
    for (const issue of parsed.error.issues) {
      const where = ['commands', index, ...issue.path].join('.')
      errors.push(`${where}: ${issue.message}`)
    }
  })
  if (errors.length > 0) {
    throw new CliError(['Invalid commands; nothing was applied:', ...errors].join('\n  '))
  }
  return { commands, primitive }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Where validation accepted a command only by changing what was written: the
 * document schemas repair a bad value to its default (`.catch`) and drop a key
 * they do not know, which is right for reading a stored plan but would turn a
 * typo in a batch into a silent edit. Fields the schema adds are fine.
 */
function silentRepairs(
  input: unknown,
  output: unknown,
  path: readonly (string | number)[],
): string[] {
  const where = path.join('.')
  if (Array.isArray(input)) {
    if (!Array.isArray(output) || output.length !== input.length) {
      return [`${where}: is not allowed as written`]
    }
    return input.flatMap((item: unknown, i) => silentRepairs(item, output[i], [...path, i]))
  }
  if (isRecord(input)) {
    if (!isRecord(output)) return [`${where}: is not allowed as written`]
    return Object.keys(input).flatMap((key) =>
      key in output
        ? silentRepairs(input[key], output[key], [...path, key])
        : [`${[...path, key].join('.')}: is not a field of this command`],
    )
  }
  return Object.is(input, output)
    ? []
    : [
        `${where}: ${JSON.stringify(input)} is not allowed (it would be saved as ${JSON.stringify(output)})`,
      ]
}
