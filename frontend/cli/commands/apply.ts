import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { editorCommandSchema } from '@/engine/commandSchema'
import type { EditorCommand } from '@/engine/commands'
import { looksLikePlanDocument } from '@/export/jsonExport'
import { healJoints } from '@/schema/jointHealing'
import { readPlanDocument } from '@/schema/planDocumentSchema'
import type { PlanDocument } from '@/types/plan'

import { editPlan } from '../editPlan'
import type { CommandBatch } from '../editPlan'
import { CliError } from '../io'
import type { CliIo } from '../io'
import { stringOption } from '../options'
import type { CommandContext } from './context'

const STDIN_SOURCE = '-'

const USAGE =
  'Usage: plan apply <plan> <commands.json | -> (--base <file> | --force) ' +
  '[--dry-run] [--inverse-out <file>]'

const MISSING_BASE =
  'apply needs the plan as the batch was written against it, to refuse the batch ' +
  'if what it edits has changed since: save `plan show <plan> --json` before ' +
  'writing the batch and give it as --base <file>, or give --force to apply ' +
  'without that check. Nothing was applied.'

/** A batch as read from its file: the commands, and the base it may carry. */
export interface ParsedBatch extends CommandBatch {
  /** The plan the batch was written against, when the file carries it (an inverse file does). */
  base: PlanDocument | null
}

/**
 * `plan apply <plan> <commands.json | ->`: applies a batch of commands as one
 * transaction, under the same rules as the editor, then saves the plan. The
 * batch is read and validated before the plan is loaded. Unless `--force`, it
 * needs its base (the plan as the batch was written against it, from `--base`
 * or the batch file) and is refused when the plan changed since in what it
 * edits or builds on.
 */
export async function applyCommandBatch(context: CommandContext): Promise<number> {
  const [planRef, source] = context.positionals
  if (!planRef || !source) throw new CliError(USAGE)
  const { base: carriedBase, ...batch } = parseBatch(
    await readSource(source, context.io, 'command file'),
    source,
  )
  const force = context.values.force === true
  const baseFile = stringOption(context.values, 'base')
  if (baseFile !== null && carriedBase !== null) {
    throw new CliError(`${source} carries its own base; leave out --base.`)
  }
  let base: PlanDocument | null = carriedBase
  if (baseFile !== null) {
    base = readBase(
      parseJson(await readSource(baseFile, context.io, 'base file'), baseFile),
      baseFile,
    )
  }
  if (base === null && !force) throw new CliError(MISSING_BASE)
  return editPlan(context, planRef, () => ({ batch, created: [] }), {
    base: force ? null : base,
  })
}

async function readSource(source: string, io: CliIo, what: string): Promise<string> {
  if (source === STDIN_SOURCE) return io.readStdin()
  try {
    return await readFile(source, 'utf-8')
  } catch {
    throw new CliError(`Cannot read the ${what} ${path.resolve(source)}.`)
  }
}

function parseJson(text: string, source: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new CliError(`${source} is not valid JSON.`)
  }
}

/**
 * Reads a base: what `plan show --json` prints, a plan file, or a bare
 * document; read and healed the way the CLI loads a plan, so it compares with
 * the plan as loaded.
 */
function readBase(raw: unknown, source: string): PlanDocument {
  const candidate = isRecord(raw) && isRecord(raw.document) ? raw.document : raw
  if (!looksLikePlanDocument(candidate)) {
    throw new CliError(
      `${source} does not hold a plan; a base is what \`plan show <plan> --json\` prints, or a plan file.`,
    )
  }
  try {
    return healJoints(readPlanDocument(candidate).document)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new CliError(`${source}: ${reason}`)
  }
}

/**
 * Reads a batch: a JSON array of commands, or `{ "commands": [...] }` with an
 * optional `"primitive": true` and an optional `"base"` (see {@link readBase}).
 * Every command is validated before any applies.
 */
export function parseBatch(text: string, source: string): ParsedBatch {
  const raw = parseJson(text, source)
  let items: unknown
  let primitive = false
  let base: PlanDocument | null = null
  if (Array.isArray(raw)) {
    items = raw
  } else if (isRecord(raw) && 'commands' in raw) {
    items = raw.commands
    primitive = raw.primitive === true
    if (raw.base !== undefined) base = readBase(raw.base, `${source} (its base)`)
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
  return { commands, primitive, base }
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
