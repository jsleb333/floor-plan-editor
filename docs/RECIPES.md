# Recipes

Step-by-step guides for the recurring extension tasks the architecture was
designed to make routine. Read [ARCHITECTURE.md](ARCHITECTURE.md) first for
the concepts each recipe leans on. Finish every recipe with `poe check` and
`cd frontend && npm run lint && npm run test`. Run the frontend tests through
`npm run test` (extra arguments go after `--`), not a bare `npx vitest`: the
script starts Vitest through `scripts/runVitest.ts`, which works around a
Vitest bug that fails every suite when the shell's Windows drive letter is
lower-case (`c:\`, VS Code's default).

## Add a device type

The catalog is data-driven (REQUIREMENTS D5): a plain new device type is
pure registry data — no service, resolver, migrator or component changes.
The type id must be **identical** in every registry; parity tests on both
sides enforce it.

1. **Backend registry** — `backend/models/device_type.py`: add the member to
   the `DeviceType` enum and its row to `DEVICE_CATALOG` (`mount`:
   wall/ceiling/free, `voltage_v` or `None`, `default_load_w`, plus
   `is_source=True` if the type is a circuit source — see below).
2. **Frontend type** — `frontend/src/types/plan.ts`: add the same string to
   the `DeviceType` union.
3. **Frontend catalog** — `frontend/src/devices/catalog.ts`: add the type to
   the ordered `DEVICE_TYPES` array (this fixes its position in the picker)
   and to `DEVICE_CATALOG` (label, `legendFr`, mount, voltage, default load,
   `searchTerms` for the picker, plus an optional `footprint` in inches when the
   type has a real size — see REQUIREMENTS D2; omit it for a symbolic type).
4. **Pictogram** — `frontend/src/devices/pictograms.ts`: add a
   `DEVICE_PICTOGRAMS` entry — a list of shapes in the 12×12 box, consistent
   with common electrical-plan symbols. The renderers
   (`DevicePictogram.vue`, `DeviceGlyph.vue`, `DevicePicker.vue`) and the SVG
   export iterate the registries, so no component changes are needed.
5. **Tests** — update the two parity guards:
   `tests/models/test_device_type.py` (member count + catalog coverage) and
   `frontend/tests/devices/catalog.test.ts` (`BACKEND_TYPES` array + count).

Only step outside the registries when the type needs *behavior*, not just a
symbol. Neither of the two roles a type can carry is such a case: a `footprint`
on the catalog row is enough for `utils/geometry/devices.ts` to draw and
hit-test the type at true scale and for the Inspector and tool options to
expose its dimensions, and `is_source` on both catalog rows is enough to make
the type a connectivity root everywhere (`circuit_validation_service.py`,
`utils/circuits.ts`, `EditorPage.vue` all read the flag). A new source type
also wants a fixture in `tests/fixtures/circuit_validation/`.

## Add a plan schema migration

Needed whenever `PlanDocument` gains, renames or restructures a field.
Documents are migrated lazily on read, one version at a time; old versions
are never rejected and a pre-migration copy is kept automatically
(`document_backups` table), so a migration is cheap insurance — write one
even for additive changes.

1. **Bump the version** — `backend/constants.py`: increment
   `CURRENT_SCHEMA_VERSION` (say 5 → 6).
2. **Write the step** — `backend/core/plan_migrator.py`: add a
   `_migrate_v5_to_v6(document)` staticmethod. Work on the raw dict,
   `setdefault` new fields (documents may predate any optional field), and
   set `document["schema_version"] = 6` at the end.
3. **Register it** — in `PlanMigrator.__init__`, add `5: self._migrate_v5_to_v6`
   to `self._steps`.
4. **Update the model** — `backend/models/plan_document.py`: add the field
   **with a default**. Every `PlanDocument` field must have one so older
   client payloads still validate during the autosave window where the SPA
   is outdated.
5. **Mirror the frontend** — `frontend/src/schema/planDocumentSchema.ts`:
   increment its `CURRENT_SCHEMA_VERSION` too and add the field with a default
   (the types in `frontend/src/types/plan.ts` are inferred from it), and initialize it wherever new documents or
   elements are built (check `stores/editor.ts` and
   `frontend/tests/helpers/planFactory.ts`).
6. **Tests** — `tests/core/test_plan_migrator.py`: add a `_v5_document()`
   builder and a test walking v5 → v6; the existing older-version tests
   already assert the walk ends at `CURRENT_SCHEMA_VERSION`, so they cover
   the new step transitively. Update the shared corpus in
   `tests/fixtures/plan_migration/` (its README has the rules): the version in
   every `expected_document` and in the refused "above current" document, a
   fixture entering at the old version, and the "already current" one showing
   what is new.
7. **Demo plan** — `backend/app/demo/basement_demo.json` is a version-5 document;
   it migrates on first read, so it only needs regenerating if you want it
   to exercise the new field.

Never write a step that drops or rewrites user data destructively — if a
field's meaning changes, keep the old value recoverable in the new shape.
Downgrades don't exist: a document newer than the backend raises
`UnsupportedSchemaVersionError`.

## Add an editor tool

Tools are headless state machines wired together in `EditorPage.vue`; the
canvas only emits world-coordinate pointer events. Skim an existing tool
first — `useDimensionTool.ts` (two-click) or `useStairsTool.ts`
(press-drag-release) are the smallest templates.

1. **Registry** — `frontend/src/components/editor/tools.ts`: add the id to
   `ToolId` and an entry to `TOOLS` (name, unique lowercase shortcut, Lucide
   icon, `enabled: true`). The tool rail, tooltips and the `?` shortcut
   overlay all derive from this.
2. **Composable** — `frontend/src/composables/useFooTool.ts`: follow the
   conventional interface — options carry reactive inputs (walls, snapping,
   `pixelsPerInch`) plus a `commit` callback; return a computed `preview`,
   `setCursor`, `onClick` (or `onPress`/`onRelease`), `handleKey(key)`
   returning `true` when consumed, `setAlt` if Alt-sensitive, and
   `deactivate`. Keep it pure: no store imports, no DOM.
3. **Wire it in `frontend/src/pages/EditorPage.vue`** — the bulk of the work:
   - instantiate it with `commit: x => editorStore.mutate({ type: …, … })`;
   - dispatch in `handleCanvasPress` (and release/double-click if used) and
     fan out `setCursor` in `handleCursorMove`;
   - route keys in `handleActiveToolKey`, and Alt in `setAltEverywhere`;
   - call `deactivate` + reset in the `watch(activeTool, …)`;
   - if it takes typed lengths, include its `inputBuffer` in the
     `statusInputBuffer` computed and claim its keys in the `suppress`
     callback of `useToolShortcuts`;
   - render its overlay in the `ViewportCanvas` slot behind a
     `v-if="activeTool === 'foo'"` guard.
4. **Overlay component** — `frontend/src/components/editor/FooToolOverlay.vue`
   (if the tool draws a preview): an SVG `<g>` consuming the `preview` prop
   and `hairline`, including snap markers/guides so the outcome is visible
   before the click (E6).
5. **Side panel** — `frontend/src/components/editor/EditorSidePanel.vue`: add
   a `TOOL_HINTS` entry (placement hint text) and, if the tool has options,
   an options/inspector component and its template branch.
6. **Only if the tool creates a new element type** — extend the document and
   command machinery:
   - `frontend/src/types/plan.ts`: element interface + `PlanDocument` field —
     this changes the schema, so follow
     [Add a plan schema migration](#add-a-plan-schema-migration) too;
   - `frontend/src/engine/commands.ts`: `add/update/removeFoo` variants in
     `EditorCommand`, handled in `applyCommand` and `invertCommand`;
   - `frontend/src/engine/commandSchema.ts`: a schema per new variant and
     field, so the plan CLI accepts it (the build fails until every variant
     and field has one);
   - `frontend/src/engine/planEngine.ts`: cascade rules in `executeCommand`
     if other elements can reference it;
   - `frontend/src/stores/editor.ts`: `updateKeyOf` for the update variant;
     selection kind + `pruneSelection` if selectable;
   - a layer component to render it, plus hit-testing in `useSelectTool.ts`
     and export support in `frontend/src/export/svgExport.ts`;
   - geometry helpers go in `frontend/src/utils/geometry/` as pure functions.
7. **Tests** — `frontend/tests/composables/useFooTool.test.ts` driving the
   composable headlessly (see `useWireTool.test.ts` for the pattern:
   construct with plain refs, call `setCursor`/`onClick`, assert commits).

## Edit a plan from the terminal

The plan CLI reads, edits, validates and renders plans under the editor's own
rules (cascades, wall constraints, joint adoption), without a browser. Design
and limits: [PLAN_ENGINE_CLI.md](PLAN_ENGINE_CLI.md). Run it from `frontend/`;
`npm run plan -- --help` lists every command and option.

1. **Pick the plan.** A backend plan is named by its id, a unique id prefix or
   its exact name, and needs the backend running (`poe api`). A path ending in
   `.json` is a plan file in the editor's JSON export format: export a plan
   from the editor, or start one with `npm run plan -- create Basement --out basement.json`.
   Plans in the browser build's IndexedDB are reached the same way: export,
   edit the file, import.
2. **Read it.** `show <plan>` lists every element with its id (lengths in
   inches, y growing down), and says which face of each closed wall is left.
   `validate <plan>` lists the findings the editor shows: the circuits, and the
   openings, devices and dimension ends a shortened wall no longer fits. They are
   information: the exit status stays 0. `--json` adds them as
   `clampedAttachments`, with the stored and the drawn position of each.
3. **Edit it.** The shortcut commands build elements the way the editor's
   tools do:

   ```bash
   npm run plan -- wall add basement.json --points "0,0 240,0 240,180 0,180" --closed --id shell
   npm run plan -- device add basement.json --type panel --wall shell --segment 3 --at 90 --id panel
   npm run plan -- device add basement.json --type outlet --wall shell --segment 0 --at 60 --id o1
   npm run plan -- device add basement.json --type outlet --wall shell --segment 0 --at 180 --id o2
   npm run plan -- circuit add basement.json --name Outlets --breaker 15
   npm run plan -- wire add basement.json --circuit Outlets --chain panel,o1,o2
   ```

   `--at` is where the element's centre sits, in inches from the start
   vertex of the wall segment; `--side`/`--swing` take `inside`/`outside`
   on a closed wall. Anything else goes through `apply <plan> <batch.json>
   --base <base.json>` with raw `EditorCommand`s (or `-` to read them from
   stdin); a batch is one transaction, and a typo in it is refused rather
   than repaired. The base is the plan the batch was written against: save
   `show <plan> --json > base.json` before writing the batch. If the plan
   has changed since in anything the batch edits or builds on (someone
   moved that wall, edited that device, added a device on a wall the batch
   removes), `apply` lists what changed and saves nothing; show the plan
   again and rewrite the batch. Edits elsewhere are kept. `--force` skips
   the check.

   Default loads per device type (REQUIREMENTS §5.9 tier 2) are set this way.
   This batch makes 750 W the baseboard default, then gives it to the
   baseboards that draw 1000 W:

   ```json
   [
     { "type": "setDeviceDefaultLoad", "deviceType": "baseboard_heater", "loadW": 750 },
     { "type": "applyDeviceDefaultLoad", "deviceType": "baseboard_heater", "fromLoadW": 1000 }
   ]
   ```

   The first command alone only affects devices placed later: the ones already
   there keep their load, written as their own `load_w`. `"loadW": null` returns
   the type to the catalog default. Without `fromLoadW`, the second command
   replaces every other load of the type, including those set by hand.

   To move several joined walls together, give them all to one `updateWalls`
   command, each as it must end up:

   ```json
   [{ "type": "updateWalls", "walls": [{ "id": "north", "...": "..." }, { "id": "east", "...": "..." }] }]
   ```

   Each lands exactly there, and the walls joined to them follow once. One
   `updateWall` per wall lets the walls pull each other about in between, which
   can shift what stands on them.

   `removeDevice` and `removeWall` delete the wires of the devices that go,
   unless the command asks to reconnect them. Each circuit is then bridged
   around those devices, with the wire ids you give:

   ```json
   [
     { "type": "removeWall", "wallId": "partition", "wires": "reconnect", "bridgeWireIds": ["b1", "b2"] }
   ]
   ```

   One id per wire touching a deleted device is always enough; unused ids are
   ignored, and too few refuses the batch.
4. **Check it.** `render <plan> --out plan.png` draws the editor's SVG export
   (`.svg` writes it as is). `--no-structure`, `--no-devices` and `--no-legend`
   each leave that part out; wires stay without the devices.

Every edit takes `--dry-run` (report, save nothing) and `--inverse-out
<file>` (write the batch that undoes it, applied with `apply`; it carries its
own base, so an undo is refused once what it reverts was edited again). Before
experimenting on a real plan, duplicate it in the editor. An editor that has
the plan open shows a CLI edit within about two seconds (its undo history
starts over). If it had unsaved edits at that moment, it stops saving and asks
which version to keep, so nothing is lost silently.

To add a CLI command: a module in `frontend/cli/commands/` registered in
`COMMANDS` (`cli/run.ts`) and the usage text; an edit builds its commands in
a pure function (see `cli/shortcuts.ts`) and hands them to `editPlan`
(`cli/editPlan.ts`), which applies, checks, saves and reports. Test it under
`frontend/tests/cli/` with `// @vitest-environment node` and the `runCli`
helper, on a temporary plan file.
