import type { PlanCreateOptions } from '@/persistence/ports'
import { planDocumentSchema } from '@/schema/planDocumentSchema'
import type { PlanDocument } from '@/types/plan'

/**
 * The document a newly created plan starts with, matching what `PlanService.create_plan`
 * builds server-side (spec P5): empty collections, the current schema version,
 * and the three seedable settings from the home-page creation card.
 *
 * It is produced by parsing the seeded fields through {@link planDocumentSchema}
 * rather than by listing every field, because that schema's `.default()`s are
 * already the mirror of the backend model's defaults. Spelling them out a second
 * time here would be a second definition of "empty plan", free to drift from the
 * first.
 *
 * An underlay takes the creation card's `underlay_transform` — the photo
 * measured, sized and centred on the new plan's view — or, without one, the
 * DEFAULT transform (origin (0,0), no rotation, scale 1), exactly as the backend
 * does.
 *
 * @param options The creation card's optional seeds; omitted fields take the
 *   document defaults.
 */
export function createDefaultPlanDocument(options: PlanCreateOptions = {}): PlanDocument {
  return planDocumentSchema.parse({
    underlay:
      options.underlay_asset_id === undefined
        ? null
        : { image_ref: options.underlay_asset_id, transform: options.underlay_transform },
    thickness_presets_in: options.thickness_presets_in,
    display_precision_in: options.display_precision_in,
  })
}
