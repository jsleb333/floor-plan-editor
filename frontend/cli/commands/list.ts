import * as restPlans from '@/persistence/rest/restPlansAdapter'

import { EXIT_OK } from '../io'
import type { CommandContext } from './context'

/** `plan list`: the plans on the backend, archived ones marked. */
export async function listPlansCommand(context: CommandContext): Promise<number> {
  const plans = await restPlans.listPlans()
  if (context.json) {
    context.io.out(JSON.stringify(plans, null, 2))
    return EXIT_OK
  }
  if (plans.length === 0) {
    context.io.out('No plans.')
    return EXIT_OK
  }
  for (const plan of plans) {
    const archived = plan.archived_at ? '  (archived)' : ''
    context.io.out(`${plan.id}  ${plan.name}  updated ${plan.updated_at}${archived}`)
  }
  return EXIT_OK
}
