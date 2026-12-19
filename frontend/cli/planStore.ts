import { readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { ApiError } from '@/api/client'
import { parsePlanJson, serializePlanJson } from '@/export/jsonExport'
import type { ImportedPlan } from '@/export/jsonExport'
import * as restPlans from '@/persistence/rest/restPlansAdapter'
import { healJoints } from '@/schema/jointHealing'
import type { DocumentIssue } from '@/schema/planDocumentSchema'
import type { PlanDocument, PlanSummary } from '@/types/plan'

import { CliError } from './io'

const HTTP_NOT_FOUND = 404
const HTTP_CONFLICT = 409
const PLAN_FILE_EXTENSION = '.json'

/** A plan loaded by the CLI, in the state the editor would open it in. */
export interface LoadedPlan {
  /** The backend plan id, or the absolute path of the plan file. */
  id: string
  name: string
  /** The document after `healJoints`, exactly as the editor adopts it. */
  document: PlanDocument
  /** The revision a save must name (optimistic concurrency); `null` for a file. */
  revision: number | null
  /** What reading the file repaired or dropped; always empty for the backend. */
  readIssues: DocumentIssue[]
}

/** Where plans are loaded from and saved to. */
export interface PlanStore {
  readonly kind: 'rest' | 'file'
  load(ref: string): Promise<LoadedPlan>
  /** Saves `document` over `plan`; resolves to the new revision (`null` for a file). */
  save(plan: LoadedPlan, document: PlanDocument): Promise<number | null>
}

/** Whether a plan reference names a plan file rather than a backend plan. */
export function isPlanFileRef(ref: string): boolean {
  return ref.toLowerCase().endsWith(PLAN_FILE_EXTENSION)
}

/** The store a plan reference belongs to. */
export function storeFor(ref: string): PlanStore {
  return isPlanFileRef(ref) ? filePlanStore : restPlanStore
}

/**
 * Resolves a reference to one plan: an exact id, a unique id prefix, or an
 * exact name (case-insensitive). Throws when nothing or several plans match.
 */
export function resolvePlanRef(ref: string, plans: readonly PlanSummary[]): PlanSummary {
  const exact = plans.find((plan) => plan.id === ref)
  if (exact) return exact
  const lowered = ref.toLowerCase()
  for (const matches of [
    plans.filter((plan) => plan.id.startsWith(ref)),
    plans.filter((plan) => plan.name.toLowerCase() === lowered),
  ]) {
    if (matches.length === 1) return matches[0]
    if (matches.length > 1) {
      const listed = matches.map((plan) => `  ${plan.id}  ${plan.name}`).join('\n')
      throw new CliError(`"${ref}" matches several plans; give more of the id:\n${listed}`)
    }
  }
  throw new CliError(`No plan matches "${ref}". Run \`plan list\` to see the plans.`)
}

export const restPlanStore: PlanStore = {
  kind: 'rest',

  async load(ref: string): Promise<LoadedPlan> {
    const summary = resolvePlanRef(ref, await restPlans.listPlans())
    const plan = await restPlans.getPlan(summary.id)
    return {
      id: plan.id,
      name: plan.name,
      document: healJoints(plan.document),
      revision: plan.revision,
      readIssues: [],
    }
  },

  async save(plan: LoadedPlan, document: PlanDocument): Promise<number | null> {
    if (plan.revision === null) throw new Error('A backend plan always carries a revision.')
    try {
      const result = await restPlans.savePlanDocument(plan.id, {
        revision: plan.revision,
        document,
      })
      return result.revision
    } catch (error) {
      if (error instanceof ApiError && error.status === HTTP_CONFLICT) {
        throw new CliError(
          `"${plan.name}" changed since it was loaded (revision ${plan.revision}). ` +
            'Nothing was saved; run the command again.',
        )
      }
      if (error instanceof ApiError && error.status === HTTP_NOT_FOUND) {
        throw new CliError(`"${plan.name}" no longer exists. Nothing was saved.`)
      }
      throw error
    }
  },
}

export const filePlanStore: PlanStore = {
  kind: 'file',

  async load(ref: string): Promise<LoadedPlan> {
    const filePath = path.resolve(ref)
    let text: string
    try {
      text = await readFile(filePath, 'utf-8')
    } catch {
      throw new CliError(`Cannot read the plan file ${filePath}.`)
    }
    let imported: ImportedPlan
    try {
      imported = parsePlanJson(text, path.basename(filePath))
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new CliError(`${filePath}: ${reason}`)
    }
    return {
      id: filePath,
      name: imported.name,
      document: healJoints(imported.document),
      revision: null,
      readIssues: imported.issues,
    }
  },

  async save(plan: LoadedPlan, document: PlanDocument): Promise<number | null> {
    await writePlanFile(plan.id, plan.name, document)
    return null
  },
}

/**
 * Writes a plan file in the UI's export format, through a temporary file so an
 * interrupted write never leaves half a plan behind.
 */
export async function writePlanFile(
  filePath: string,
  name: string,
  document: PlanDocument,
): Promise<void> {
  const text = serializePlanJson({ name, document }, new Date().toISOString())
  const temporary = `${filePath}.tmp`
  await writeFile(temporary, `${text}\n`, 'utf-8')
  await rename(temporary, filePath)
}
