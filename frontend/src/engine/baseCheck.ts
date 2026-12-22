import { effectiveDeviceLoad } from '@/devices/catalog'
import { readPlanDocument } from '@/schema/planDocumentSchema'
import type { PlanDocument } from '@/types/plan'

/**
 * How each part of a document takes part in the check: `elements` is a list of
 * elements with ids, compared one element at a time; `setting` is compared as
 * a whole; `view` (where the editor looks, what it had armed) never conflicts.
 * A `Record` over every key, so a new document field does not compile until it
 * is classified here.
 */
const DOCUMENT_PARTS: Record<keyof PlanDocument, 'elements' | 'setting' | 'view'> = {
  schema_version: 'view',
  viewport: 'view',
  active_tool: 'view',
  active_mode: 'view',
  underlay: 'setting',
  catalog_defaults: 'setting',
  thickness_presets_in: 'setting',
  display_precision_in: 'setting',
  preset_lists: 'setting',
  walls: 'elements',
  joints: 'elements',
  guides: 'elements',
  openings: 'elements',
  stairs: 'elements',
  labels: 'elements',
  dimensions: 'elements',
  devices: 'elements',
  circuits: 'elements',
  wires: 'elements',
  control_links: 'elements',
}

const PART_NAMES = Object.keys(DOCUMENT_PARTS) as (keyof PlanDocument)[]

/** Something a batch edits or builds on that changed between its base and now. */
export interface BaseConflict {
  /** The document field it lives in: a list (`walls`, `devices`, …) or a setting (`underlay`, …). */
  part: keyof PlanDocument
  /** The element's id; `null` for a setting. */
  id: string | null
  /** What became of it between the base and the current document. */
  change: 'added' | 'removed' | 'edited'
}

/** What {@link checkAgainstBase} found. */
export interface BaseCheck {
  /** Elements and settings the batch edits or builds on that changed since the base. */
  conflicts: BaseConflict[]
  /** How many elements and settings changed since the base, conflicting or not. */
  changedSinceBase: number
}

/** The four documents of one check: the batch applied to its base, and to the current plan. */
export interface BaseCheckRuns {
  /** The document the batch was written against. */
  base: PlanDocument
  /** The batch applied to `base`. */
  baseResult: PlanDocument
  /** The document as it is now. */
  current: PlanDocument
  /** The batch applied to `current`. */
  currentResult: PlanDocument
}

interface Entry {
  part: keyof PlanDocument
  id: string | null
  value: unknown
}

/**
 * Checks a batch written against an older copy of a plan (its base) before it
 * applies to the plan as it is now, so it never overwrites an edit made in the
 * meantime. It conflicts when something it edits, or builds on, changed since
 * the base:
 *
 * - it edits whatever the batch changes, cascades included, applied to either
 *   document: a removed wall also takes the devices added on it since, and a
 *   replayed default load reaches the devices that follow it;
 * - it builds on the elements those name (the wall a device sits on, the
 *   devices a wire joins, the circuit it belongs to).
 *
 * Changes elsewhere in the plan do not conflict, and the view (viewport, armed
 * tool and mode) never does.
 */
export function checkAgainstBase(runs: BaseCheckRuns): BaseCheck {
  const base = entriesOf(runs.base)
  const current = entriesOf(runs.current)
  const versions = [base, entriesOf(runs.baseResult), current, entriesOf(runs.currentResult)]

  const touched = new Set([
    ...changedKeys(base, versions[1]),
    ...changedKeys(current, versions[3]),
    ...devicesWithNewLoad(runs.base, runs.baseResult),
    ...devicesWithNewLoad(runs.current, runs.currentResult),
  ])
  const keysById = new Map<string, string[]>()
  for (const version of versions) {
    for (const [key, entry] of version) {
      if (entry.id === null) continue
      const keys = keysById.get(entry.id) ?? []
      if (!keys.includes(key)) keys.push(key)
      keysById.set(entry.id, keys)
    }
  }
  const relevant = new Set(touched)
  for (const key of touched) {
    for (const version of versions) {
      for (const text of stringsIn(version.get(key)?.value)) {
        for (const referenced of keysById.get(text) ?? []) relevant.add(referenced)
      }
    }
  }

  // The base and the current plan were read differently (a file through the
  // schema reader, the backend as stored), so they compare in the reader's
  // shape: a field the reader fills in is not a change.
  const readBase = entriesOf(readPlanDocument(runs.base).document)
  const readCurrent = entriesOf(readPlanDocument(runs.current).document)
  const sinceBase = changedKeys(readBase, readCurrent)
  const conflicts = sinceBase
    .filter((key) => relevant.has(key))
    .map((key): BaseConflict => {
      const before = readBase.get(key)
      const now = readCurrent.get(key)
      const entry = before ?? now
      if (entry === undefined) throw new Error(`No entry for ${key}.`)
      return {
        part: entry.part,
        id: entry.id,
        change: before === undefined ? 'added' : now === undefined ? 'removed' : 'edited',
      }
    })
  return { conflicts, changedSinceBase: sinceBase.length }
}

/** Every element and setting of `document`, keyed by part and id; the view is left out. */
function entriesOf(document: PlanDocument): Map<string, Entry> {
  const entries = new Map<string, Entry>()
  for (const part of PART_NAMES) {
    const kind = DOCUMENT_PARTS[part]
    if (kind === 'view') continue
    const value: unknown = document[part]
    if (kind === 'setting') {
      entries.set(part, { part, id: null, value })
      continue
    }
    if (!Array.isArray(value)) continue
    for (const element of value) {
      const id = isRecord(element) && typeof element.id === 'string' ? element.id : null
      if (id === null) throw new Error(`An element of ${part} has no id.`)
      entries.set(`${part}/${id}`, { part, id, value: element })
    }
  }
  return entries
}

function changedKeys(before: Map<string, Entry>, after: Map<string, Entry>): string[] {
  const keys = new Set([...before.keys(), ...after.keys()])
  return [...keys].filter((key) => !valuesEqual(before.get(key)?.value, after.get(key)?.value))
}

/**
 * Keys of the devices whose load differs between the two documents, whether
 * their own load changed or the plan default they follow did (spec §5.9 tier 2).
 */
function devicesWithNewLoad(before: PlanDocument, after: PlanDocument): string[] {
  const loadsBefore = new Map(
    before.devices.map((device) => [
      device.id,
      effectiveDeviceLoad(device, before.catalog_defaults),
    ]),
  )
  return after.devices
    .filter((device) => {
      const loadBefore = loadsBefore.get(device.id)
      return (
        loadBefore !== undefined &&
        loadBefore !== effectiveDeviceLoad(device, after.catalog_defaults)
      )
    })
    .map((device) => `devices/${device.id}`)
}

function stringsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsIn)
  if (isRecord(value)) return Object.values(value).flatMap(stringsIn)
  return []
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Equality of JSON-shaped values; a key holding `undefined` counts as absent, as it does once saved. */
function valuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item: unknown, index) => valuesEqual(item, b[index]))
    )
  }
  if (!isRecord(a) || !isRecord(b)) return false
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].every((key) => valuesEqual(a[key], b[key]))
}
