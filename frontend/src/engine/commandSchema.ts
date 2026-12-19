import { z } from 'zod'

import type { EditorCommand } from '@/engine/commands'
import {
  circuitSchema,
  controlLinkSchema,
  deviceSchema,
  dimensionSchema,
  guideSchema,
  jointSchema,
  labelSchema,
  openingSchema,
  stairsSchema,
  underlaySchema,
  viewportSchema,
  wallSchema,
  wireSchema,
} from '@/schema/planDocumentSchema'
import { PRESET_LIST_NAMES } from '@/utils/presetLists'

const presetListNameSchema = z.enum([
  PRESET_LIST_NAMES.doorWidth,
  PRESET_LIST_NAMES.windowWidth,
  PRESET_LIST_NAMES.stairsWidth,
])

const index = z.number().int().nonnegative().optional()

const commandUnion = z.discriminatedUnion('type', [
  z.object({ type: z.literal('setViewport'), viewport: viewportSchema }),
  z.object({ type: z.literal('setActiveTool'), toolId: z.string() }),
  z.object({ type: z.literal('setActiveMode'), modeId: z.string() }),
  z.object({ type: z.literal('setThicknessPresets'), presetsIn: z.array(z.number()) }),
  z.object({ type: z.literal('setDisplayPrecision'), precisionIn: z.number().nullable() }),
  z.object({
    type: z.literal('setPresetList'),
    name: presetListNameSchema,
    valuesIn: z.array(z.number()),
  }),
  z.object({
    type: z.literal('addWall'),
    wall: wallSchema,
    joints: z.array(jointSchema).optional(),
    index,
  }),
  z.object({ type: z.literal('addJoints'), joints: z.array(jointSchema) }),
  z.object({ type: z.literal('removeJoints'), jointIds: z.array(z.string()) }),
  z.object({ type: z.literal('updateWall'), wallId: z.string(), wall: wallSchema }),
  z.object({ type: z.literal('removeWall'), wallId: z.string() }),
  z.object({
    type: z.literal('splitWall'),
    wallId: z.string(),
    at: z.union([
      z.object({ vertex_index: z.number().int().nonnegative() }),
      z.object({ segment_index: z.number().int().nonnegative(), t: z.number() }),
    ]),
    newWallId: z.string(),
  }),
  z.object({ type: z.literal('joinWalls'), wallId: z.string(), otherWallId: z.string() }),
  z.object({ type: z.literal('addGuide'), guide: guideSchema, index }),
  z.object({ type: z.literal('updateGuide'), guideId: z.string(), guide: guideSchema }),
  z.object({ type: z.literal('removeGuide'), guideId: z.string() }),
  z.object({ type: z.literal('addOpening'), opening: openingSchema, index }),
  z.object({ type: z.literal('updateOpening'), openingId: z.string(), opening: openingSchema }),
  z.object({ type: z.literal('removeOpening'), openingId: z.string() }),
  z.object({ type: z.literal('addStairs'), stairs: stairsSchema, index }),
  z.object({ type: z.literal('updateStairs'), stairsId: z.string(), stairs: stairsSchema }),
  z.object({ type: z.literal('removeStairs'), stairsId: z.string() }),
  z.object({ type: z.literal('addLabel'), label: labelSchema, index }),
  z.object({ type: z.literal('updateLabel'), labelId: z.string(), label: labelSchema }),
  z.object({ type: z.literal('removeLabel'), labelId: z.string() }),
  z.object({ type: z.literal('addDimension'), dimension: dimensionSchema, index }),
  z.object({
    type: z.literal('updateDimension'),
    dimensionId: z.string(),
    dimension: dimensionSchema,
  }),
  z.object({ type: z.literal('removeDimension'), dimensionId: z.string() }),
  z.object({ type: z.literal('addDevice'), device: deviceSchema, index }),
  z.object({ type: z.literal('updateDevice'), deviceId: z.string(), device: deviceSchema }),
  z.object({ type: z.literal('removeDevice'), deviceId: z.string() }),
  z.object({ type: z.literal('addCircuit'), circuit: circuitSchema, index }),
  z.object({ type: z.literal('updateCircuit'), circuitId: z.string(), circuit: circuitSchema }),
  z.object({ type: z.literal('removeCircuit'), circuitId: z.string() }),
  z.object({ type: z.literal('addWire'), wire: wireSchema, index }),
  z.object({ type: z.literal('updateWire'), wireId: z.string(), wire: wireSchema }),
  z.object({ type: z.literal('removeWire'), wireId: z.string() }),
  z.object({ type: z.literal('addControlLink'), link: controlLinkSchema, index }),
  z.object({ type: z.literal('removeControlLink'), linkId: z.string() }),
  z.object({ type: z.literal('setUnderlay'), underlay: underlaySchema.nullable() }),
])

/** Compiles only while every {@link EditorCommand} variant has a schema above. */
type AssertCovered<Uncovered extends never> = Uncovered

export type UncoveredCommandTypes = AssertCovered<
  Exclude<EditorCommand['type'], z.infer<typeof commandUnion>['type']>
>

/**
 * Validates commands that arrive from outside the editor (the plan CLI) before
 * they reach the engine. Its output is typed as {@link EditorCommand}, and
 * {@link UncoveredCommandTypes} breaks the build when a variant has no schema.
 */
export const editorCommandSchema: z.ZodType<EditorCommand> = commandUnion
