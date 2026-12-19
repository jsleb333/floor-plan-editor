import { validatePlan } from '@/utils/circuits'

import { formatIssues, formatPlan } from '../format'
import { CliError, EXIT_OK } from '../io'
import { storeFor } from '../planStore'
import type { CommandContext } from './context'

/** `plan show <plan>`: every element of the plan with its id, and a validation summary. */
export async function showPlan(context: CommandContext): Promise<number> {
  const [planRef] = context.positionals
  if (!planRef) throw new CliError('Usage: plan show <plan> [--json]')
  const plan = await storeFor(planRef).load(planRef)
  const validation = validatePlan(plan.document)
  if (context.json) {
    context.io.out(
      JSON.stringify(
        {
          id: plan.id,
          name: plan.name,
          revision: plan.revision,
          read_issues: plan.readIssues,
          document: plan.document,
          validation,
        },
        null,
        2,
      ),
    )
    return EXIT_OK
  }
  context.io.out(formatPlan(plan, validation))
  if (plan.readIssues.length > 0) {
    context.io.out(
      `Repaired while reading the file:\n  ${formatIssues(plan.readIssues).join('\n  ')}`,
    )
  }
  return EXIT_OK
}
