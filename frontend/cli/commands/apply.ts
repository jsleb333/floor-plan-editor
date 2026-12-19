import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { editorCommandSchema } from '@/engine/commandSchema'
import type { EditorCommand } from '@/engine/commands'
import { applyBatch, replayCommands } from '@/engine/planEngine'
import type { EngineResult } from '@/engine/planEngine'
import { readPlanDocument } from '@/schema/planDocumentSchema'
import type { DocumentIssue } from '@/schema/planDocumentSchema'
import type { PlanDocument } from '@/types/plan'
import { validatePlan } from '@/utils/circuits'

import { counted, formatApplied, formatIssues, shellArgument, validationFindings } from '../format'
import { CliError, EXIT_OK } from '../io'
import type { CliIo } from '../io'
import { storeFor } from '../planStore'
import type { CommandContext } from './context'

const STDIN_SOURCE = '-'

/** Commands to apply, and whether to replay them exactly instead of running the rules. */
interface CommandBatch {
  commands: EditorCommand[]
  primitive: boolean
}

/** The file `--inverse-out` writes: primitive, so applying it replays exactly. */
interface InverseFile {
  primitive: true
  commands: EditorCommand[]
}

/**
 * `plan apply <plan> <commands.json | ->`: applies a batch of commands as one
 * transaction, under the same rules as the editor, then saves the plan.
 */
export async function applyCommandBatch(context: CommandContext): Promise<number> {
  const [planRef, source] = context.positionals
  if (!planRef || !source) {
    throw new CliError(
      'Usage: plan apply <plan> <commands.json | -> [--dry-run] [--inverse-out <file>]',
    )
  }
  const batch = parseBatch(await readSource(source, context.io), source)
  const store = storeFor(planRef)
  const plan = await store.load(planRef)
  const result = batch.primitive
    ? replayCommands(plan.document, batch.commands)
    : applyBatch(plan.document, batch.commands)
  const applied = result.applied.map((entry) => entry.command)

  const introduced = introducedIssues(plan.document, result.document)
  if (introduced.length > 0) {
    throw new CliError(
      [
        'The batch would leave the plan inconsistent; nothing was saved:',
        ...formatIssues(introduced),
      ].join('\n  '),
    )
  }

  const findings = validationFindings(validatePlan(result.document), result.document)
  const willSave = applied.length > 0 && !context.dryRun
  const revision = willSave ? await store.save(plan, result.document) : plan.revision
  const inversePath =
    willSave && context.inverseOut ? await writeInverse(context.inverseOut, result) : null

  if (context.json) {
    context.io.out(
      JSON.stringify(
        {
          plan: { id: plan.id, name: plan.name },
          applied,
          refusals: result.refusals,
          saved: willSave,
          revision,
          findings,
          inverse_path: inversePath,
        },
        null,
        2,
      ),
    )
    return EXIT_OK
  }
  reportText(context.io, {
    requested: batch.commands.length,
    applied,
    refusals: result.refusals,
    findings,
    saved: willSave,
    dryRun: context.dryRun,
    name: plan.name,
    revision,
    inversePath,
    planId: plan.id,
  })
  return EXIT_OK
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
      commands.push(parsed.data)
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

/** Issues reading `after` reports that reading `before` did not. */
function introducedIssues(before: PlanDocument, after: PlanDocument): DocumentIssue[] {
  const key = (issue: DocumentIssue): string => `${issue.path}|${issue.code}|${issue.message}`
  const known = new Set(readPlanDocument(before).issues.map(key))
  return readPlanDocument(after).issues.filter((issue) => !known.has(key(issue)))
}

async function writeInverse(target: string, result: EngineResult): Promise<string> {
  const inverses: EditorCommand[] = []
  for (let i = result.applied.length - 1; i >= 0; i--) {
    const inverse = result.applied[i].inverse
    if (inverse) inverses.push(inverse)
  }
  const file: InverseFile = { primitive: true, commands: inverses }
  const filePath = path.resolve(target)
  await writeFile(filePath, `${JSON.stringify(file, null, 2)}\n`, 'utf-8')
  return filePath
}

interface ApplyReport {
  requested: number
  applied: EditorCommand[]
  refusals: string[]
  findings: string[]
  saved: boolean
  dryRun: boolean
  name: string
  revision: number | null
  inversePath: string | null
  planId: string
}

function reportText(io: CliIo, report: ApplyReport): void {
  if (report.refusals.length > 0) {
    io.out(`Refused:\n  ${report.refusals.join('\n  ')}`)
  }
  if (report.applied.length === 0) {
    io.out(
      report.refusals.length > 0
        ? 'Nothing applied.'
        : 'Nothing applied: the batch is empty, or its commands target elements that do not exist.',
    )
    return
  }
  io.out(
    `Applied ${counted(report.requested, 'command')} as ${counted(report.applied.length, 'step')}:\n  ${formatApplied(report.applied).join('\n  ')}`,
  )
  io.out(
    report.findings.length === 0
      ? 'Validation: no findings.'
      : `Validation findings:\n  ${report.findings.join('\n  ')}`,
  )
  if (report.dryRun) {
    io.out('Dry run: nothing was saved.')
  } else if (report.saved) {
    const revision = report.revision === null ? '' : ` (revision ${report.revision})`
    io.out(`Saved "${report.name}"${revision}.`)
  }
  if (report.inversePath) {
    io.out(
      `Undo with: plan apply ${shellArgument(report.planId)} ${shellArgument(report.inversePath)}`,
    )
  }
}
