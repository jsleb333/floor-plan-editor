import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

import { DEFAULT_GRID_SIZE_IN, GRID_SIZE_CHOICES_IN } from '@/utils/grid'
import { DEFAULT_DISPLAY_PRECISION_IN, DISPLAY_PRECISION_CHOICES_IN } from '@/utils/units'

const DISPLAY_PRECISION_KEY = 'floor-plan:display-precision'
const GRID_SIZE_KEY = 'floor-plan:grid-size'
const EXPANDED_SECTIONS_KEY = 'floor-plan:expanded-sections'

/** The sections of the app that collapse; all start collapsed. */
const SECTION_IDS = [
  'plan-defaults',
  'archived-plans',
  'device-defaults',
  'inspector-more',
] as const
export type SectionId = (typeof SECTION_IDS)[number]

type ExpandedSections = Partial<Record<SectionId, boolean>>

function readChoice(key: string, choices: readonly number[]): number | null {
  try {
    const stored = Number(window.localStorage.getItem(key))
    return choices.find((choice) => choice === stored) ?? null
  } catch {
    return null
  }
}

function readExpandedSections(): ExpandedSections {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(EXPANDED_SECTIONS_KEY) ?? '{}')
    if (typeof parsed !== 'object' || parsed === null) return {}
    const record = parsed as Partial<Record<SectionId, unknown>>
    return Object.fromEntries(SECTION_IDS.map((id) => [id, record[id] === true]))
  } catch {
    return {}
  }
}

function persist(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Storage may be blocked or full; the preference still holds for the session.
  }
}

/**
 * App-wide preferences (spec §5.9 tier 1), persisted in the browser's
 * localStorage and shared by every plan. Each one has its own key, so two open
 * tabs changing different preferences do not overwrite each other.
 */
export const usePreferencesStore = defineStore('preferences', () => {
  /** Rounding step of displayed lengths, for plans without their own override. */
  const displayPrecisionIn = ref(
    readChoice(DISPLAY_PRECISION_KEY, DISPLAY_PRECISION_CHOICES_IN) ?? DEFAULT_DISPLAY_PRECISION_IN,
  )
  /** Pitch of both the drawn grid and grid snapping. */
  const gridSizeIn = ref(readChoice(GRID_SIZE_KEY, GRID_SIZE_CHOICES_IN) ?? DEFAULT_GRID_SIZE_IN)
  const expandedSections = ref<ExpandedSections>(readExpandedSections())

  watch(displayPrecisionIn, (value) => persist(DISPLAY_PRECISION_KEY, String(value)))
  watch(gridSizeIn, (value) => persist(GRID_SIZE_KEY, String(value)))
  watch(expandedSections, (value) => persist(EXPANDED_SECTIONS_KEY, JSON.stringify(value)))

  function isExpanded(id: SectionId): boolean {
    return expandedSections.value[id] ?? false
  }

  function setExpanded(id: SectionId, expanded: boolean): void {
    if (isExpanded(id) === expanded) return
    expandedSections.value = { ...expandedSections.value, [id]: expanded }
  }

  return { displayPrecisionIn, gridSizeIn, expandedSections, isExpanded, setExpanded }
})
