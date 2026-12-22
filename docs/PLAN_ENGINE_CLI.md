# Plan engine and CLI — design

Status: delivered (PRs 1–5); the MCP wrapper is not started · Audience: the
maintainer, and the Claude sessions that will implement it · Author: Jean-Samuel
Leboeuf · Updated: 2026-12-19

Items marked _proposed, to be validated by SP-1_ may change with the spike's
answer.

## Overview

### Context

The backend is a document store: it saves, migrates and validates whole plan
documents and knows nothing about editing ([ARCHITECTURE.md](ARCHITECTURE.md)).
Every editing rule lives in the frontend:

- `applyCommand` and `invertCommand` in `stores/editor.ts` are already pure
  functions over `PlanDocument` and `EditorCommand`.
- The rules that make an edit _correct_ are not. `mutate()` holds the cascades
  (a removed wall takes its openings and devices with it, a removed device its
  wires and control links, a removed circuit its wires) and the wall-constraint
  step (`solveConstraints`). `commitTransaction()` adopts new relations
  (`deriveJoints`) ([WALL_NETWORK.md](WALL_NETWORK.md) §5–6). All of it sits
  inside the Pinia store, interleaved with undo history and transactions.
- Tool composables (`useDeviceTool`, `useOpeningTool`, …) turn pointer input
  into commands, using pure helpers from `utils/geometry` where they exist.

### Objective

Today nothing outside a browser can read, change or look at a plan while
following those rules. Claude can edit code and run tests, but cannot carry out
"add a 15 A circuit for the kitchen outlets" on a real plan, nor check that a
code change still produces correct plans. Hand-editing JSON through `PUT
/plans/{id}` bypasses cascades, constraints and joints.

The aim: Claude, scripts and tests make plan edits under exactly the rules the
UI applies, and check the result as text and as an image.

| Measure | Starting point (2026-12-19) | Target |
|---|---|---|
| End-to-end scenario through the CLI alone: create a plan, draw a closed 4-wall room, add a door, place outlets at given distances along walls, create a circuit, wire the outlets, validate, render a PNG. The result opened in the UI is identical, and `healJoints` on load changes nothing. | not possible | passes, as an automated test |
| Existing editor store tests (`tests/stores/editor.test.ts`, 67 cases) after the extraction | pass | pass unchanged |

### Scope

At the end, we will have:

- A **plan engine** ([glossary](#annex-glossary)): pure functions that apply a
  command with its cascades, constraint solving and relation adoption, and
  return the primitive commands applied with their inverses. The editor store
  and the CLI both use it; the store keeps undo, transactions and selection.
- A **CLI**, run with `npm run plan -- <command>` from `frontend/`:
  - `list`, `create <name>`
  - `show <plan>`: walls, openings, devices, circuits and wires with their ids,
    plus validation issues
  - `apply <plan> <commands.json | ->`: a batch of `EditorCommand`s validated
    with Zod and applied as one transaction; `--dry-run` saves nothing;
    `--inverse-out <file>` writes the batch that reverts it
  - shortcut commands for common edits: `wall add`, `opening add`,
    `device add`, `circuit add`, `wire add`, each printing the ids it created
  - `validate <plan>`: the circuit checks of `utils/circuits.ts` and the attachments
    clamped by a short wall (`engine/clampedAttachments.ts`)
  - `render <plan> -o <file.png|file.svg>`: the existing SVG export, rasterised
  - `--json` on every command, for scripts
- Two **stores**: `rest` (the running backend, the same plans the UI shows) and
  `file` (a plan JSON file, as written by the UI's JSON export).

We will not have:

- An MCP server. It is a thin follow-up over the same engine once the CLI is
  stable.
- Coverage of UI behaviour: snapping, gestures, tool state, viewport. That is
  Playwright's job.
- Live updates of an editor that has the plan open (see
  [Risks](#risks)).
- Direct access to plans in the browser build's IndexedDB. Export to JSON,
  use the `file` store, import back.
- Underlay images in renders (v1 renders the plan without its underlay).
- Any backend change.

### Constraints and principles

Constraints:

- The UI's behaviour does not change. The engine extraction is a move, proven by
  the existing store tests.
- The browser build keeps shedding the REST adapter, and the REST build keeps
  shedding IndexedDB (the comment in `persistence/plans.ts`).
- Frontend conventions in [.claude/CLAUDE.md](../.claude/CLAUDE.md) apply to the
  new code.

Principles:

- **One implementation of each rule.** The CLI calls the same functions as the
  UI; when a rule it needs is buried in a composable, it is extracted, never
  copied. (Contrary: a small separate implementation tuned for scripting.)
- **The CLI speaks commands; shortcut commands are sugar.** Anything the UI can
  do is reachable through `apply` with raw commands, so a missing shortcut never
  blocks. (Contrary: a curated verb-only interface.)
- **Output is for a reader that cannot see the canvas.** `show` lists ids and
  real dimensions; `render` closes the loop visually.

### Solution summary

```
  editor UI                                 CLI (tsx, Node)
  tools ─▶ stores/editor.ts                 cli/main.ts ─▶ shortcut commands
            undo, transactions,                │                 │
            selection, autosave                ▼                 ▼
                 │                          apply / show / validate / render
                 ▼                                  │
        ┌──────────────────────────────────────────────────────┐
        │ engine/  (pure, no Vue, no Pinia, no persistence)    │
        │   applyCommand · invertCommand                       │
        │   executeCommand: cascades + solveConstraints        │
        │   adoptRelations: deriveJoints at commit             │
        └──────────────────────────────────────────────────────┘
                 │ uses                             │
        utils/geometry, schema/, utils/circuits     export/svgExport ─▶ resvg ─▶ PNG
                                                    │
                                     store: rest (api/client, base URL)
                                            file (readPlanDocument)
```

The rules move out of the Pinia store into a pure engine; the store keeps what
is about an editing session (undo, selection, autosave). A Node CLI loads a
plan from the backend or a file, runs commands through the engine, saves, and
can print the plan as text or render it to PNG through the existing SVG export.

## Detailed design

### Main components

- **`frontend/src/engine/`** (new). `commands.ts` takes the `EditorCommand`
  type, `applyCommand` and `invertCommand` from the store unchanged.
  `planEngine.ts` adds:
  - `executeCommand(document, command)` → `{ document, commands, inverses }`:
    the cascades of today's `mutate()` (including `guidesFreedBy`) and, for
    `updateWall`, the constraint step, expanded into primitive commands applied
    in order. Since W3, a command that moves devices also carries their wires'
    control points along; an optional third argument, one `WireBaselines` map
    per transaction, makes that path-independent across a drag.
  - `adoptRelations(document, touchedWallIds)` → the `addJoints` command, or
    none: today's `adoptNewRelations`.
  - `applyBatch(document, commands)`: `executeCommand` for each, then
    `adoptRelations` once — one transaction, as the CLI needs it.
- **`stores/editor.ts`** (changed). `mutate()` calls `executeCommand` and
  records what it returns; `commitTransaction()` calls `adoptRelations`. Undo
  coalescing (`updateKeyOf`), transactions and selection stay.
- **`export/svgExport.ts`** (changed). `embedUnderlay` moves to its own module,
  so `buildPlanSvg` no longer imports `persistence/assets` (which reads
  `import.meta.env` and pulls in IndexedDB at load).
- **`api/client.ts`** (changed). The `/api` base URL becomes configurable, so
  the REST adapter works from Node against `http://127.0.0.1:47825`.
- **`frontend/cli/`** (new). Argument parsing, the two stores, the commands
  listed in [Scope](#scope), text and JSON formatting, and the rasteriser
  (`@resvg/resvg-js`, _proposed, to be validated by SP-1_). Dev dependencies:
  `tsx`, `@resvg/resvg-js`.

### Main flows

#### Apply a batch from the CLI

1. The store loads the plan: `rest` → `getPlan` (document + revision); `file`
   → JSON, unwrap the export envelope, `readPlanDocument` (validation and
   migrations).
2. `healJoints`, as `adoptPlan` does in the editor.
3. The batch is parsed with a Zod schema of `EditorCommand`; shortcut commands
   build the same commands with generated ids.
4. `applyBatch` returns the new document and the inverse batch.
5. `--dry-run` stops here and prints the summary. Otherwise the store saves:
   `rest` → `savePlanDocument` with the loaded revision; `file` → write back,
   keeping the envelope.
6. Print created ids, the validation summary, and write `--inverse-out` if
   asked.

#### Edit in the UI (unchanged behaviour)

Tool → `store.mutate` → `executeCommand` → store records commands and inverses
in the open transaction → `commitTransaction` → `adoptRelations` → one undo
step → autosave.

#### Render

Load as above → `buildPlanSvg(document, options)` → SVG string → resvg → PNG
file. Claude reads the PNG to check the result.

### Justifications

- **A Python CLI or MCP on the backend**: rejected. The rules live in
  TypeScript; a second implementation breaks _one implementation of each rule_,
  and it would not reach the browser build.
- **Hand-written JSON through `PUT /plans/{id}`**: rejected. It bypasses
  cascades, constraints and relation adoption.
- **Driving the UI with Playwright as the editing channel**: rejected for edits.
  Precise numeric edits through pointer simulation are slow and brittle.
  Playwright stays the tool for UI behaviour.
- **MCP first**: deferred. A CLI serves the maintainer and Claude (through
  Bash) alike and is easier to test; MCP becomes a thin wrapper later.
- **Rendering through a headless browser**: rejected for v1. `buildPlanSvg`
  already produces a string; a rasteriser is enough unless SP-1 says otherwise.

### Other considerations

- **Tests.** Engine unit tests under `tests/engine/` (cascades, constraint step,
  relation adoption, inverses round-trip). Store tests run unchanged. CLI tests
  under `tests/cli/` with `// @vitest-environment node`, on temporary files
  through the `file` store, so they need no backend. The end-to-end scenario of
  the [objective](#objective) is one of them.
- **Import hygiene.** An ESLint `no-restricted-imports` rule forbids `vue`,
  `pinia` and `@/persistence/*` in `engine/` and in the SVG export, so the CLI
  stays loadable in Node.
- **Safety with real plans.** `--dry-run` and `--inverse-out` make every `rest`
  edit previewable and reversible. Duplicating a plan before experiments is the
  documented habit.
- **Conventions.** `engine/` and `cli/` join the frontend structure in
  `.claude/CLAUDE.md`; `cli/` joins the ESLint and TypeScript configs.
  [ARCHITECTURE.md](ARCHITECTURE.md) gains a short section on the engine, and
  [RECIPES.md](RECIPES.md) a recipe for the CLI.

## Risks and open questions

### Risks

- **The extraction shifts subtle store behaviour** (cascade order, nested
  transactions, coalescing). Reduced by keeping the first PR a pure move with no
  behaviour change, gated by the 67 store tests, plus engine tests written
  before the move.
- **Shortcut commands drift from what the tools do** (device side and
  orientation, opening clamping, typed distances). Reduced by calling the same
  pure helpers (`projectDeviceOntoWalls`, `deviceWallGaps`, `projectOntoWalls`,
  `clampOpeningT`); logic found inline in a composable is extracted in the same
  PR.
- **A CLI write while the editor has the plan open.** ~~Reload the editor after
  a CLI write.~~ Settled after delivery (2026-12-19): the editor polls the
  plan's revision and shows a CLI write within about two seconds; when it
  holds unsaved edits it stops saving and asks which version wins instead of
  dropping either ([ARCHITECTURE.md](ARCHITECTURE.md), Autosave). Its undo
  history starts over at each outside change.
- **Render differs from the browser export** (fonts behind `sans-serif`, an SVG
  feature resvg handles differently). SP-1.
- **Long UUIDs make `show` output hard to use.** A plan is found by exact id,
  unique id prefix or exact name. Element ids are printed in full, because a
  batch names them in full (settled in PR 3).
- **Sides are relative to the drawing direction.** A device's `side` and a
  door's `swing: 'in'` both mean left of travel along the wall, so on a
  clockwise room "left" is outside: the PR 3 QA run put every outlet outside
  the room by following the field names. `show` now prints each closed wall's
  winding and which face is left; the shortcut commands of PR 4 take
  `inside`/`outside` and resolve left or right themselves.

### Open questions

None blocks the design.

| Subject | To decide | How, blocking? | Unblocks | Starting proposal |
|---|---|---|---|---|
| ~~Shortcut commands in v1~~ | settled in PR 4 | | | `wall add`, `opening add`, `device add`, `circuit add`, `wire add` (with `--chain`); sides and door swings as `inside`/`outside` or `left`/`right` |
| ~~409 on a `rest` save~~ | settled in PR 3 | | | fails with a clear message and saves nothing |
| ~~Where the CLI lives~~ | settled in PR 3 | | | `frontend/cli/`, type-checked by `tsconfig.cli.json` |
| ~~Render regression snapshots~~ | settled in PR 4 | | | the CLI's SVG is tested equal to `buildPlanSvg`; the PNG only for format and size |
| Underlay in renders | when and how | after v1; no | digitising checks | `rest` store only, through the assets adapter |

## Annex: suggested split into PRs

Five small PRs, in order; MCP comes after.

| PR | Content | Files (estimated) | Depends on |
|---|---|---|---|
| 1. `refactor: extract the plan engine from the editor store` | `engine/commands.ts`, `engine/planEngine.ts`; the store delegates; engine tests | `src/engine/*`, `src/stores/editor.ts`, `tests/engine/*` | nothing |
| 2. `refactor: make the SVG export and REST client loadable in Node` | move `embedUnderlay`; configurable API base; import restriction rule; SP-1 | `src/export/*`, `src/api/client.ts`, `eslint.config.ts` | nothing |
| 3. `feat: plan CLI with rest and file stores` | `tsx`; `list`, `create`, `show`, `apply`, `validate`; `--json`, `--dry-run`, `--inverse-out` | `cli/*`, `package.json`, `tsconfig*.json`, `tests/cli/*` | 1, 2 |
| 4. `feat: CLI render and shortcut commands` | resvg render; the five shortcut commands; end-to-end scenario test | `cli/*`, helpers extracted from `src/composables/*` into `src/utils/geometry/*`, `tests/cli/*` | 3 |
| 5. `docs: plan engine and CLI` | CLAUDE.md structure, ARCHITECTURE.md section, RECIPES.md recipe | `.claude/CLAUDE.md`, `docs/*` | 4 |

## Annex: suggested spikes

| Spike | Question | Duration | Answer criterion | What changes |
|---|---|---|---|---|
| SP-1 | Does `buildPlanSvg` load and run under `tsx` once `embedUnderlay` is split out, and does `@resvg/resvg-js` turn its output for the demo plan into a PNG equivalent to the browser's PNG export? | half a day | Yes if it loads with no browser global, and the PNG shows the same walls, symbols, pictograms and legible labels. | If fonts differ: ship a font file and pass it to resvg. If resvg mishandles a feature: v1 renders SVG only, PNG through Playwright. |

**SP-1 answer (2026-12-19): yes, resvg is kept.** Under `tsx`, the demo plan
(schema v5) went through `readPlanDocument` (migrated, no issues),
`healJoints`, `validatePlan` and `buildPlanSvg` with its legend, and resvg
rasterised the 51 kB SVG to a 2000 px PNG in about 1.6 s. Walls, openings,
stairs, all 49 devices with pictograms, the 46 wires in circuit colours,
dimensions, labels and the legend all render legibly. Fonts: `sans-serif` is
mapped to Arial from the system fonts, which holds on Windows; a machine
without Arial needs a bundled font file, so regression snapshots compare the
SVG string, not the PNG. Not done: a side-by-side comparison with the
browser's own PNG export, which needs a browser.

## Annex: implementation notes

- An undo restores a plan's content, not its JSON byte for byte: undoing a
  wall removal re-adds the wall's joints at the end of the list, as the editor
  does (a store test asserts it). Joints are looked up by id, so order is not
  meaningful.
- Shortcut commands build elements exactly as the editor's tools do, from the
  same values: the wall tool's thickness presets, the opening tool's default
  widths and `clampOpeningT`, the device tool's unset overrides, the circuits
  panel's defaults and next free colour, and the wire tool's
  `autoCurveControlPoints`. The defaults that lived in a composable or a
  component moved to `utils/` so both sides import them.
- `apply` rejects a value the document schemas would repair (`.catch`) and a
  field they would drop, so a typo in a batch never becomes a silent edit.
- `apply` needs the batch's base (`--base`, or `--force` to go without), and
  refuses a batch when what it edits or builds on changed since: a batch
  written against revision 16 once re-added walls over revision 42, and the
  `removeWall` cascade took the editor's newer devices with it (2026-12-20).
- The first save of a plan stored before connectivity existed (the seeded demo
  plan, for one) persists what `healJoints` derives on load, exactly as the
  editor's first autosave does.

- `executeCommand` keeps today's recursion: a `removeWall` cascade routes the
  hosted devices through the device cascade, so their wires and links go too
  (or, with `wires: 'reconnect'`, their wires are bridged around them), and
  frees the guides and dimension ends anchored to the wall where they are.
- `addDimension` and `updateDimension` store, for each anchored end, the point
  it resolves to, so a batch may give any `p1`/`p2` for an anchored end (spec
  S8); `show` prints each end where it is drawn and what it follows.
- `splitWall`, `joinWalls` and `updateWalls` exist only as engine commands:
  `applyCommand` gives them no primitive meaning, so a `"primitive": true` batch
  ignores them.
  When the engine refuses a command (a cut through a door, walls that do not meet, or
  an `addWire`/`updateWire` that would put a non-source device on a second
  circuit, REQUIREMENTS C3),
  `apply` (like every command that edits, through `cli/editPlan.ts`) lists the
  reason under `Refused:` (`refusals` in `--json`) and the
  rest of the batch still applies.
- The constraint step needs the document _after_ the wall edit, so the engine
  applies commands as it expands them rather than expanding first.
- `index` fields on `add*` commands stay optional; the CLI never needs them.
- The `file` store writes the same envelope as `exportPlanJson`, so a file
  round-trips through the UI's import.
- `crypto.randomUUID` is a Node global; no polyfill needed.
- Node's `fetch` needs an absolute URL; the CLI sets the API base from
  `--api` (default `http://127.0.0.1:47825`, the dev proxy target).

## Annex: glossary

- **Plan engine**: the pure functions in `src/engine/` that apply commands with
  every editing rule; no undo, no selection, no I/O.
- **Command**: an `EditorCommand`, the only way to change a plan document.
- **Primitive command**: a command `applyCommand` applies as is, without
  cascade or constraint.
- **Cascade**: the primitive commands an edit implies for dependent elements
  (a wall's openings and devices, a device's wires).
- **Relation adoption**: recording the joints an edit's geometry now implies,
  once per transaction (`adoptRelations`).
- **Shortcut command**: a CLI verb (`device add`, …) that builds commands from
  human-sized arguments.
- **Store (CLI)**: where the CLI loads and saves a plan: `rest` or `file`. Not
  to be confused with a Pinia store.
