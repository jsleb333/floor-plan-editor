import { access } from 'node:fs/promises'
import path from 'node:path'

import * as restPlans from '@/persistence/rest/restPlansAdapter'
import { CURRENT_SCHEMA_VERSION, readPlanDocument } from '@/schema/planDocumentSchema'

import { CliError, EXIT_OK } from '../io'
import { isPlanFileRef, writePlanFile } from '../planStore'
import type { CommandContext } from './context'

/**
 * `plan create <name>`: a new empty plan on the backend, or with `--out` a new
 * plan file. Prints the id (or path) to use with the other commands.
 */
export async function createPlanCommand(context: CommandContext): Promise<number> {
  const [name] = context.positionals
  if (!name) {
    throw new CliError('Usage: plan create <name> [--description <text>] [--out <file.json>]')
  }
  const target = context.out === null ? null : await newFileTarget(context.out)
  let id: string
  if (target === null) {
    const plan = await restPlans.createPlan(name, { description: context.description ?? '' })
    id = plan.id
  } else {
    const { document } = readPlanDocument({ schema_version: CURRENT_SCHEMA_VERSION })
    await writePlanFile(target, name, document)
    id = target
  }
  context.io.out(context.json ? JSON.stringify({ id, name }, null, 2) : id)
  return EXIT_OK
}

async function newFileTarget(out: string): Promise<string> {
  if (!isPlanFileRef(out)) throw new CliError(`A plan file must end in .json: ${out}`)
  const filePath = path.resolve(out)
  const exists = await access(filePath).then(
    () => true,
    () => false,
  )
  if (exists) throw new CliError(`${filePath} already exists; choose another path.`)
  return filePath
}
