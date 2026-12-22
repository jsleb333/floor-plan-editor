import { findClampedAttachments } from '@/engine/clampedAttachments'
import { validatePlan } from '@/utils/circuits'

import { validationFindings } from '../format'
import { CliError, EXIT_OK } from '../io'
import { storeFor } from '../planStore'
import type { CommandContext } from './context'

/**
 * `plan validate <plan>`: the checks the editor runs live, on circuits (spec
 * C4/C5/W4) and on attachments clamped by a shortened wall (spec §4.2), as a
 * list of findings. Findings are information, not failures: the exit
 * status stays 0 whenever the plan could be read.
 */
export async function validatePlanCommand(context: CommandContext): Promise<number> {
  const [planRef] = context.positionals
  if (!planRef) throw new CliError('Usage: plan validate <plan> [--json]')
  const plan = await storeFor(planRef).load(planRef)
  const validation = validatePlan(plan.document)
  const findings = validationFindings(validation, plan.document)
  if (context.json) {
    const clampedAttachments = findClampedAttachments(plan.document)
    context.io.out(JSON.stringify({ validation, clampedAttachments, findings }, null, 2))
    return EXIT_OK
  }
  context.io.out(findings.length === 0 ? 'No findings.' : `Findings:\n  ${findings.join('\n  ')}`)
  return EXIT_OK
}
