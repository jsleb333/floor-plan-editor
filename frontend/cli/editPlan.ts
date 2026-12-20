import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { checkAgainstBase } from '@/engine/baseCheck'
import type { BaseCheck } from '@/engine/baseCheck'
import type { EditorCommand } from '@/engine/commands'
import { applyBatch, replayCommands } from '@/engine/planEngine'
import type { EngineResult } from '@/engine/planEngine'
import { readPlanDocument } from '@/schema/planDocumentSchema'
import type { DocumentIssue } from '@/schema/planDocumentSchema'
import type { PlanDocument } from '@/types/plan'
import { validatePlan } from '@/utils/circuits'

import type { CommandContext } from './commands/context'
import {
  counted,
  formatApplied,
  formatConflicts,
  formatIssues,
  shellArgument,
  validationFindings,
} from './format'
import { CliError, EXIT_OK } from './io'
import type { CliIo } from './io'
import { storeFor } from './planStore'

/** Commands to apply, and whether to replay them exactly instead of running the rules. */
export interface CommandBatch {
  commands: EditorCommand[]
  primitive: boolean
}

/** What a command makes of the loaded plan: the batch to run and the ids it creates. */
export interface PlannedEdit {
  batch: CommandBatch
  /** Ids of the elements the batch creates, printed so later commands can name them. */
  created: string[]
}

/** How an edit is checked before it saves. */
export interface EditChecks {
  /**
   * The plan the batch was written against. When given, the edit is refused if
   * the plan changed since in what the batch edits or builds on.
   */
  base: PlanDocument | null
}

/**
 * The file `--inverse-out` writes: primitive, so applying it replays exactly,
 * and carrying the plan as the edit left it, so an undo is refused once what it
 * would revert has been edited again.
 */
interface InverseFile {
  primitive: true
  base: PlanDocument
  commands: EditorCommand[]
}

/**
 * Loads a plan, runs the edit `plan` derives from it through the engine as one
 * transaction, refuses a result the document reader would have to repair, then
 * saves (unless `--dry-run`) and reports. Shared by `apply` and every shortcut
 * command, so they all follow the same rules and print the same report.
 *
 * @param context The parsed invocation.
 * @param planRef Which plan to edit.
 * @param plan Builds the edit from the document as loaded.
 * @param checks What else the edit must pass; a shortcut builds its edit from
 *   the plan as loaded, so it has no older base to be checked against.
 */
export async function editPlan(
  context: CommandContext,
  planRef: string,
  plan: (document: PlanDocument) => PlannedEdit,
  checks: EditChecks = { base: null },
): Promise<number> {
  const store = storeFor(planRef)
  const loaded = await store.load(planRef)
  const { batch, created } = plan(loaded.document)
  const run = (document: PlanDocument): EngineResult =>
    batch.primitive
      ? replayCommands(document, batch.commands)
      : applyBatch(document, batch.commands)
  const result = run(loaded.document)
  const applied = result.applied.map((entry) => entry.command)

  const baseCheck =
    checks.base === null
      ? null
      : checkAgainstBase({
          base: checks.base,
          baseResult: run(checks.base).document,
          current: loaded.document,
          currentResult: result.document,
        })
  if (baseCheck !== null && baseCheck.conflicts.length > 0) {
    throw new CliError(
      [
        `"${loaded.name}" changed since the batch was written, in what it edits or builds on; nothing was saved:`,
        ...formatConflicts(baseCheck.conflicts),
        'Show the plan again, rewrite the batch against it, and apply it with that as its base.',
      ].join('\n  '),
    )
  }

  const introduced = introducedIssues(loaded.document, result.document)
  if (introduced.length > 0) {
    throw new CliError(
      [
        'The edit would leave the plan inconsistent; nothing was saved:',
        ...formatIssues(introduced),
      ].join('\n  '),
    )
  }

  const findings = validationFindings(validatePlan(result.document), result.document)
  const willSave = applied.length > 0 && !context.dryRun
  const revision = willSave ? await store.save(loaded, result.document) : loaded.revision
  const inversePath =
    willSave && context.inverseOut ? await writeInverse(context.inverseOut, result) : null

  if (context.json) {
    context.io.out(
      JSON.stringify(
        {
          plan: { id: loaded.id, name: loaded.name },
          created,
          applied,
          refusals: result.refusals,
          saved: willSave,
          revision,
          findings,
          base_check:
            baseCheck === null ? null : { changed_since_base: baseCheck.changedSinceBase },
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
    created,
    findings,
    baseCheck,
    saved: willSave,
    dryRun: context.dryRun,
    name: loaded.name,
    revision,
    inversePath,
    planId: loaded.id,
  })
  return EXIT_OK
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
  const file: InverseFile = { primitive: true, base: result.document, commands: inverses }
  const filePath = path.resolve(target)
  await writeFile(filePath, `${JSON.stringify(file, null, 2)}\n`, 'utf-8')
  return filePath
}

interface EditReport {
  requested: number
  applied: EditorCommand[]
  /** Why commands the engine refused applied nothing (a split through a door, …). */
  refusals: string[]
  created: string[]
  findings: string[]
  /** `null` when the edit was not checked against a base. */
  baseCheck: BaseCheck | null
  saved: boolean
  dryRun: boolean
  name: string
  revision: number | null
  inversePath: string | null
  planId: string
}

function reportText(io: CliIo, report: EditReport): void {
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
  if (report.created.length > 0) io.out(`Created: ${report.created.join(' ')}`)
  io.out(
    report.findings.length === 0
      ? 'Validation: no findings.'
      : `Validation findings:\n  ${report.findings.join('\n  ')}`,
  )
  if (report.baseCheck !== null) io.out(describeBaseCheck(report.baseCheck))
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

function describeBaseCheck(check: BaseCheck): string {
  if (check.changedSinceBase === 0) return 'Base: the plan has not changed since.'
  return `Base: ${counted(check.changedSinceBase, 'element')} changed since, none that this batch edits or builds on.`
}
