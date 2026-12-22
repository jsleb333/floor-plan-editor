# Architecture

How the floor plan editor actually works, aimed at someone about to change
it. [REQUIREMENTS.md](REQUIREMENTS.md) explains *what* the product does and
*why* the design decisions were made; this document maps *where* everything
lives and how the pieces fit. Coding conventions and layering rules are in
[.claude/CLAUDE.md](../.claude/CLAUDE.md).

## The big picture

The system is deliberately lopsided:

- The **backend** (`backend/`) is a thin persistence and validation service:
  it stores plan documents in SQLite, migrates old schema versions forward,
  validates circuit loads, and serves underlay images. It knows nothing about
  editing.
- The **frontend** (`frontend/src/`) owns everything interactive: geometry
  derivation, rendering, tools, undo/redo, snapping, export. The canvas is a
  single SVG tree rendered by Vue components.

The contract between them is the **plan document** — one versioned JSON blob
(`PlanDocument`, defined twice and kept in sync: Pydantic in
`backend/models/plan_document.py`, TypeScript in `frontend/src/types/plan.ts`).
The editor mutates its in-memory copy and autosaves the whole document; the
backend never sees fine-grained edits.

```
 user input                                    ┌──────────────────────┐
     │                                         │ backend              │
     ▼                                         │                      │
 tool composable ──commit──▶ editor store ──▶  │ PUT /api/plans/{id}  │
     │                        │  (debounced    │  revision check      │
     ▼                        │   autosave)    │  SQLite JSON column  │
 preview overlay              ▼                └──────────────────────┘
                          documentVersion++
                              │
                              ▼
                  layers re-derive geometry and re-render
```

## Stored vs derived

The single most important invariant: **the document stores intent, never
derived geometry.** Everything visual is recomputed on every change from the
pure functions in `frontend/src/utils/geometry/`.

| Stored (persisted in the document) | Derived (recomputed, never persisted) |
|---|---|
| Wall reference polyline + `thickness_in` + `reference` side + `closed` + `locked_segments`; how walls connect, in the document's `joints` | The resolved wall network: outline rings, mitred corners, butt caps, tee clips, shared edges |
| Opening `{wall_id, segment_index, t, width_in, style, …}` | Jambs, opening rect, the door symbol of any style (leaves, swing arcs, sliding/pocket panels, pocket cavity), window glazing lines |
| Attached device `{wall_id, segment_index, t, side}` (+ optional `length_in`/`depth_in`) | World anchor, pictogram rotation, hit bounds, footprint rect |
| Free device `position` + `rotation_deg` (+ optional `length_in`/`depth_in`) | Hit bounds, footprint rect |
| Wire `{from_device_id, to_device_id, control_points}` | Endpoint world positions, Bézier path |
| Stairs `{origin, rotation_deg, width_in, length_in, direction}` | Corners, treads, direction arrow |
| Label `{position, text, size_in, rotation_deg}` | Rotated text box corners (`labelCorners`), hit test, selection outline, content bounds |
| Dimension `{p1, p2, offset_in, anchor1, anchor2}` — each end free, or anchored to a wall vertex, face corner (at an end or a bend) or point along a segment | Where each anchored end is now, extension lines, ticks, live distance text |

Two consequences worth internalizing:

- Attachments are **parametric addresses**, not coordinates (REQUIREMENTS
  §4.2). Moving a wall moves its openings, devices and their wires' endpoints
  for free, because their world positions are resolved through the wall on
  every render. A wire's interior `control_points` are the one exception: they
  are absolute, so the plan engine rewrites them whenever a device moves (see
  "Editor store" below).
- The live canvas and the SVG export call the **same geometry functions**, so
  what you see is exactly what exports, and there is one implementation to
  test.

## Backend

### Layering and dependency injection

Hexagonal: `api/` (HTTP) → `core/services/` (business logic) →
`interfaces/` (ABC ports) ← `infra/` (adapters). Everything
instance-specific sits outside the hexagon in `backend/app/` — the
composition root: settings, container, app factory and startup tasks.
`backend/app/container.py` defines a single dishka `AppProvider` with
`Scope.APP` — everything is a singleton, including one shared `aiosqlite`
connection used by both repositories. Routes receive services via
`FromDishka[...]` parameters. Core never imports `AppSettings`: the
container extracts the narrow values core components declare (e.g.
`MaxAssetSizeBytes`) and injects those instead.

### Plan lifecycle, revisions, migrations

`PlanService` (`backend/core/services/plan_service.py`) owns the lifecycle:
create, list, rename, duplicate, archive/restore (soft delete —
`archived_at` timestamp, never row deletion), and permanent delete (refused
unless already archived).

**Optimistic concurrency**: every document write is
`UPDATE plans SET document=?, revision = revision + 1 WHERE id=? AND revision=?`
(`backend/infra/sqlite_plan_repository.py`). A zero rowcount means the caller
held a stale revision → `RevisionConflictError` → HTTP 409 → the client
reloads the plan.

**Schema migrations**: `PlanMigrator` (`backend/core/plan_migrator.py`) walks
raw document dicts forward one version at a time, using step functions keyed
by the version they migrate *from* (`{1: _migrate_v1_to_v2, …}`). The current
version lives in `backend/constants.py` (`CURRENT_SCHEMA_VERSION`, currently
13). Migration happens lazily in `PlanService.get_plan`: the repository returns
an *un-validated* `RawPlanRecord` (dict document), the migrator upgrades it,
and only then is it validated into `PlanDocument`. If a migration ran, a
pre-migration copy is written to the `document_backups` table
(`INSERT OR IGNORE` keyed on `(plan_id, from_version)`, so the oldest copy
per version is kept forever) before the upgraded document is persisted.
Documents *newer* than the backend raise `UnsupportedSchemaVersionError` —
never downgraded, never destroyed. The step-by-step recipe is in
[RECIPES.md](RECIPES.md#add-a-plan-schema-migration).

That is also why there are four plan-shaped models
(`backend/models/`): `PlanDocument` (the versioned blob), `Plan` (identity +
lifecycle metadata + document — the API surface), `PlanSummary`
(metadata-only, for cheap listing), and `RawPlanRecord` (metadata +
un-validated dict, the bridge that lets migrations run before validation).

### Circuit validation

`CircuitValidationService` (`backend/core/services/circuit_validation_service.py`)
is pure and read-only, exposed at `GET /api/plans/{id}/validation`. Per
circuit it builds an undirected device graph from the wires and BFSes from the
**sources**: devices reached are *connected*, wired-but-unreachable devices
are *floating* (REQUIREMENTS W4). Load is summed over connected devices only,
with per-device precedence **override → plan `catalog_defaults` → built-in
catalog default** (`DeviceLoadResolver`); `amps = watts / voltage`; status is
`warning` at ≥ 80 % of the breaker rating and `over` above 100 %. It also
reports unassigned powered devices, devices wired into multiple circuits,
dangling wires, and whether any source exists at all (`has_source`,
REQUIREMENTS C1).

Editing cannot grow a multi-circuit device: the plan engine
(`frontend/src/engine/wireCircuits.ts`) refuses an `addWire`, or an
`updateWire` that changes a wire's circuit or an end, that would put a
non-source device on a second circuit (REQUIREMENTS C3). Sources are exempt;
every other device holds at most one circuit of any kind (`data` and
`low_voltage` pseudo-circuits count like `power` ones). The refusal is an
`EngineResult.refusals` entry; the wire tool leaves an ineligible target
unhighlighted, shows the reason on hover and on a refused click. Plans that
already break the rule still open and edit freely (reshaping a wire is never
refused), and the circuits panel keeps its "also on another circuit" warning
for them.

A source is any device type whose catalog row is flagged `is_source`
(`backend/models/device_catalog_entry.py`): the electrical panel, plus the
`feed_up` / `feed_down` inter-floor feeds that give a storey with no panel of
its own a connectivity root. The flag is the *only* place the role is defined —
sources root the BFS and are excluded from the connected, floating, unassigned
and multi-circuit findings, so a feed's own `load_w` override never reaches a
circuit sum: it is documentary on this plan. There is no cross-plan link
between floors.

The frontend never calls this endpoint during editing — it mirrors the exact
computation in `frontend/src/utils/circuits.ts` for instant feedback (see
below). The backend remains the source of truth for tests and automation.

### Assets and persistence

`AssetService` + `FileAssetRepository`: underlay images are validated
(JPEG/PNG whitelist, size cap from settings), stored write-once as
`<data_dir>/assets/<uuid>.<ext>` with metadata in an `assets` table, and
served with immutable cache headers. Plans live in a `plans` table with the
JSON document in a TEXT column plus metadata columns (`name`, `revision`,
timestamps, `archived_at`) so listing never parses documents.

### Demo plan and error mapping

`DemoPlanSeeder` (`backend/app/demo_plan_seeder.py`) is a startup task in
the composition root, run from the app lifespan (gated by
`FLOORPLAN_SEED_DEMO_PLAN`): if no plans exist, it uploads
`backend/app/demo/basement_photo.jpg`, splices the resulting asset id into
`basement_demo.json` (replacing the `__DEMO_ASSET__` placeholder), and
creates the demo plan. Any failure is logged and swallowed — seeding must
never block startup.

Domain exceptions map to HTTP in `backend/api/error_handlers.py`: not-found
→ 404, revision conflict / not-archived → 409, oversized asset → 413,
unsupported type → 415. `backend/app/main.py` serves the built SPA
(`frontend/dist`) with an `index.html` fallback for non-`/api` paths.

## Frontend

### Reactivity model: shallow document + version counter

The open document in the editor store (`frontend/src/stores/editor.ts`) is a
`shallowRef<PlanDocument>` — deep-proxying thousands of points would kill the
60 fps target (REQUIREMENTS §10.1). Mutations swap the document wholesale
(new object via structural sharing: only the touched collection and element
are new objects) and bump a `documentVersion` counter. Every derived
`computed` in layers and composables does `void editorStore.documentVersion`
to subscribe to that one cheap signal.

Wall geometry is resolved for the whole plan at once, since a joint makes one
wall's outline depend on another: the store's `wallNetwork` computed runs
`resolveWallNetwork` once per `documentVersion`, and rendering and snapping
share the result.

### Geometry pipeline

`frontend/src/utils/geometry/` is a pure, framework-free module (no Vue, no
DOM), re-exported through its `index.ts` barrel. Conventions: units are
inches, y grows down (SVG space), angles in radians. Module map:

| Module | Role |
|---|---|
| `vec.ts`, `lines.ts`, `polygons.ts` | Primitives: vector algebra, line/segment intersection, point projection, even-odd containment, bounds |
| `angles.ts` | The eight allowed 45° directions on global axes + `snapDirection` |
| `wallOutline.ts` | **The core**: `wallFaceOffsets` (reference side → signed face offsets), `offsetPolyline` (mitre joins with bevel fallback), `wallOutline` (input → closed rings) |
| `network/` | `resolveWallNetwork` — walls + `joints` → each wall's faces, fill rings, strokes and ends with every joint applied; the constraint solver and joint derivation (module table in [WALL_NETWORK.md](WALL_NETWORK.md)) |
| `closeLoop.ts` | `autoSquareClose` — solves the final corner of a loop as the intersection of two allowed directions (S1c) |
| `chainEdit.ts` | `setSegmentLength` — exact-dimension edits that propagate through free segments and are blocked by locks, reporting `ok`/`blocked`/`misclosure` (S3b/S3c) |
| `vertexDrag.ts` | Angle-preserving vertex drag candidates (S3), and the same along the host line a vertex rides (`constrainedVertexOnLine`, S2a) |
| `openings.ts` | Parametric address → jambs, opening rect, window glazing; `doorFigure` dispatches the six door styles (S4) to strokes — polylines plus optional quarter arcs, one dashed for the pocket cavity — with `doorSymbol` still the swing leaf/arc primitive; `projectOntoWalls` for placement |
| `devices.ts` | `deviceWorldPlacement` — attachment → world anchor/angle/bounds (+ true-size footprint rect and inscribed-glyph anchor); `deviceGlyphBox`; `deviceScreenScale` (min 14 px legibility clamp); wall-gap measurement for temp dimensions |
| `stairs.ts`, `annotations.ts`, `tempDimensions.ts` | Stairs frame/treads/arrow; dimension-line layout; temporary dimension chips (S2a): `parallelFaceGaps` for a dragged segment and `hostOffsetGaps` along a host wall (both with near face / reference / far face anchors; the second reads on the host face the subject stands on, which ends at the mitred corner, not at the reference line's vertex; `hostOffsetT` solving a typed value back to a position, `hostContactAt` telling whether a point stands on a host) — device slides use the same along-host measure for a point subject |
| `dimensionAnchors.ts` | `resolveDimension` — a dimension with its anchored ends at their live position (S8); `dimensionAnchorAt` — the anchor a snapped end records |
| `wires.ts` | `wireEndpoint` (device id → live world centre), `autoCurveControlPoints`, `wirePathData` (cubic Bézier, Catmull-Rom fallback), sampled hit-testing |

The wall render pipeline, in order (identical in canvas and export):

1. Each wall's two faces are offset from its reference line, joining
   consecutive segments at the intersection of adjacent offset lines (mitre;
   bevel fallback past a 4× mitre limit).
2. `resolveWallNetwork(walls, joints)` applies every joint to the ends it names:
   corners mitre, a tee is clipped to its host's face, flush surfaces run on.
   Open chains yield one fill ring, square-capped at free ends; closed loops
   yield two, rendered as a band. Edges shared by joined walls are left out of
   the strokes, so connected walls read as one body.
3. `ringsToPath` (`frontend/src/utils/svgPath.ts`) serializes rings to one
   `M…Z` subpath each, drawn with `fill-rule="evenodd"` in the wall's own
   colour, body and outline alike. `utils/wallColors.ts` resolves it: the
   wall's `color` override when set, otherwise the ROLE default its thickness
   implies against the plan's presets — black for the shell (at least as thick
   as the exterior preset), grey for a partition (S1f). Canvas and export call
   the one `wallColor`, and an opening reads in its host wall's colour.
4. Openings do **not** cut the wall path: `OpeningsLayer.vue` paints a
   background-filled `openingWorldRect` over the wall band, then draws jambs
   and the door/window symbol on top. The interruption and jambs are
   style-independent; only the symbol changes with `Opening.style`, and both
   the canvas and the export serialize its strokes through the one
   `doorStrokeToPath` (`utils/svgPath.ts`), so all six styles print exactly
   as they draw.

### Dimension anchors

A dimension (spec S8) measures between two ends, and each end is either a free
point or **anchored** to the wall geometry it was snapped to, so the line and
its number follow the walls. Anchors are parametric addresses like an opening's
(REQUIREMENTS §4.2), never coordinates. Four kinds cover every wall point the
snap engine offers:

| Kind | Stored | Resolves to | Recorded from the snap |
|---|---|---|---|
| `vertex` | `wall_id`, `vertex_index` | that reference-line vertex | endpoint |
| `face_end` | `wall_id`, `end`, `side` | the corner that face makes at that end, read from the resolved network, so a mitre, butt or tee corner is the corner drawn | surface end |
| `face_corner` | `wall_id`, `vertex_index`, `side`, `bevel_end` | the corner that face makes at a bend, or at any vertex of a closed wall | surface corner at a bend |
| `segment` | `wall_id`, `segment_index`, `t`, `side` | `t` inches along the segment's reference line (clamped to it), moved onto the `side` face, or left on the reference line when `side` is `null` | midpoint, projection, surface |

Rules, all in headless code:

- **Reading.** Everything that draws or measures goes through
  `resolveDimension` (`utils/geometry/dimensionAnchors.ts`): the store's
  `resolvedDimensions` feeds `DimensionsLayer`, hit-testing, the select tool and
  the Inspector; the SVG export and `planContentBounds` resolve the same way.
  The stored `p1`/`p2` of an anchored end only keeps where the end was when the
  dimension was last written (the engine refreshes it on every
  `addDimension`/`updateDimension`), the fallback if the anchor stops
  resolving.
- **Corners at a bend.** `face_corner` is computed by `faceJoinAt`
  (`network/faceCorners.ts`) with the join the wall's own faces are drawn with; no
  joint moves it. Past the mitre limit the outer face is bevelled into two
  corners, and `bevel_end` says which: the end of the segment `arriving` at the
  vertex or the start of the one `departing`, in drawing order. At a mitre there
  is one corner and `bevel_end` has no effect; placing records `arriving`. An end
  whose corner is gone still has a place: on a straightened vertex, the point of
  the face beside it; under another wall, the same point as before; on a vertex
  that became a free end, the corner that end makes; and when the wall no longer
  has the vertex, the stored `p1`/`p2`.
- **Placing.** `useDimensionTool` records an anchor only for a wall snap
  (endpoint, surface, midpoint, projection markers), and only one that resolves
  back onto the snapped point (`dimensionAnchorAt`): anchoring never moves what
  the user clicked. Where several fit, a vertex wins, then a corner at a wall end,
  then one at a bend, then a point along a segment; so a corner lying on the
  reference line anchors to the vertex, at a bend as at an end. A face point past
  the end of its segment (the overhang of an outer mitre, short of its corner), a
  guide crossing or a grid point stays free.
- **Editing.** Selecting a dimension shows a handle on each end (filled when
  anchored). Dragging one snaps like the dimension tool and **re-anchors** to
  whatever wall geometry it lands on, or becomes a **free** point anywhere else;
  Alt snaps freely. One undo step. A body drag or arrow nudge moves only the free
  ends: an anchored end moves with its wall, as an attached device does.
- **Exact edits.** `engine/dimensionEnds.ts` holds the rules the Inspector
  (`DimensionEndFields.vue`, one per end) applies: `placeDimensionEnd` puts an
  end at a point, free unless given an anchor (the end drag uses it too, with
  the anchor of its snap); `releaseDimensionEnd` frees an end where it is drawn;
  `slideDimensionEnd` sets the `t` of a `segment` anchor. They refuse a
  zero-length result and a `t` off the segment, allowing only for the rounding
  of the displayed length. `dimensionEndHost` reads a clamped end where it is
  drawn, so typing that position back settles it, like `planAcceptClamp`.
- **Integrity.** `splitWall` and `joinWalls` re-address every anchor to the
  piece, vertex and segment that holds it (reversal flips `t`, `side` and
  `bevel_end`), so the drawing is unchanged. A `face_corner` where a wall is cut
  becomes the `face_end` of the first piece; a `face_end` where two walls are
  joined becomes a `face_corner` of the merged wall, or a `segment` anchor when
  the join merges a straight run. Deleting a wall frees the ends anchored to it at their last
  resolved position, in the same undo step; no dimension is deleted. Reading a
  document whose anchor names a missing wall frees that end at its stored point
  and reports an `orphaned_wall_reference` issue.

### Canvas rendering

`ViewportCanvas.vue` is tool-agnostic: it owns pan/zoom, pointer capture,
grid/rulers, and emits world-coordinate events (`canvas-press`,
`canvas-release`, `canvas-double-click`, `cursor-move`). It provides
`hairline = 1/scale` to slot children so strokes stay ~1 px at any zoom.

Pan/zoom is split in two so both halves are testable without a DOM:

- `useViewport.ts` — pure screen↔world math (`scale = zoom × 2 px/inch`),
  `panByScreen` / `zoomAtPoint` / `fitToRect`, and the SVG root transform.
- `useViewportGestures.ts` — the input layer over it (REQUIREMENTS E5). One
  `PointerGesture` discriminated union (`idle | press | pan`) holds the live
  gesture, so a press and a pan can never overlap: with a mouse every button
  shares one `pointerId`, and independent flags used to leave the pan latched
  on. `classifyWheel` normalises `deltaMode` to pixels, then routes the event
  to zoom or pan per the `ScrollMode` preference (`auto` distinguishes coarse
  wheel notches from continuous trackpad scrolling; `zoom`/`pan` pin it —
  persisted by `useScrollMode.ts`). <kbd>Space</kbd> arms the pan modifier
  only while the pointer is over the canvas, and cancels the keydown so it
  cannot also activate a focused toolbar button.

The canvas suppresses `cursor-move` for the duration of a pan drag — the
world point under the cursor only moves because the camera does — and
re-emits once on release so tool previews resync. Zoom-to-fit is driven by
the host: `EditorPage` measures `planContentBounds` (the same geometry the
SVG export uses) on demand and calls the canvas's `fitTo(rect)`. Its `reveal(point)`
pans to a point that is off screen or under the chrome, keeping the zoom.

The draw stack is composed in `EditorPage.vue`'s template inside the canvas
slot: `UnderlayLayer`, then `StairsLayer → WallsLayer → OpeningsLayer →
ControlLinksLayer → WiresLayer → DevicesLayer → LabelsLayer →
DimensionsLayer`, then the active tool's overlay. Layers read the editor and
layers stores directly (not via props); only `hairline` and tool previews
arrive as props. Devices render as `<use href="#pict-{type}">` against a
`<symbol>` sprite built from the `DEVICE_PICTOGRAMS` registry, counter-scaled
to keep a minimum on-screen size. A type whose catalog row carries a
`DeviceFootprint` (REQUIREMENTS D2) additionally draws its true-size outline
from `deviceWorldPlacement().footprintRect` — real geometry, so never
counter-scaled — with the pictogram inscribed at the rectangle's centre, still
clamped. `length_in`/`depth_in` on the device override that footprint.

Device colour is the circuit's identity (REQUIREMENTS C2/C5). `DevicesLayer`
resolves it once, in `resolveTint`, with a fixed precedence: placement preview
→ selection → circuit colour → ink. The circuit colour comes from
`utils/circuitMembership.ts` (below) and rides on the SVG `color` presentation
attribute, since a per-circuit hex has no Tailwind token and every pictogram
shape strokes with `currentColor`; the theme cases stay Tailwind classes.
Isolation dimming is orthogonal — it only lowers opacity, so a dimmed device
keeps its colour. `stores/layers.ts` can hide a circuit's devices independently
of its wires (C6): a device drops out once EVERY circuit it belongs to is
device-hidden, while devices on no circuit and the sources always render.
`useDeviceVisibility.ts` combines that rule with the layer toggle into
`drawnDevices`, the only devices the tools hit-test, so none picks a device the
user can't see. `EditorPage` drops circuit-hidden devices from the selection
after an edit completes, not at each of its commands, since a compound edit or an
undo can hide one only between two steps.

Control-link arcs (REQUIREMENTS D6) show for selected devices and for the one
under the cursor. The layers take no pointer events, so `useControlLinkHover.ts`
finds that device from the page's `cursorWorld`, with the `deviceAtPoint` hit
test and glyph scale that clicks use, among the devices actually drawn. It
yields an id, so `ControlLinksLayer` recomputes its arcs only when the cursor
enters or leaves a linked device, and it skips the hit test on a plan without
control links.

### Export

`frontend/src/export/svgExport.ts` builds the export **as a string** — it
does not serialize the live DOM or re-render components. `buildPlanSvg`
calls the same geometry functions as the layers and concatenates elements
into named groups (`#underlay`, `#structure`, `#devices`,
`#circuit-<slug>`, `#annotations`) with real-inch coordinates, so the file is
layer-editable in Inkscape/Illustrator (X2). Colours and stroke widths come
from constants in `exportTheme.ts` (kept in sync with the Tailwind theme)
instead of CSS — except device colours, which run through the same
`deviceCircuitColor` rule the canvas uses (falling back to `EXPORT_INK`), and
wall colours, which run through `wallColor`, so both print as they draw.
`includeStructure` and `includeDevices` (X4, on by default) drop their whole
group and its legend section. `contentBounds` still measures what they leave out,
as it does the wires of an excluded circuit, so `planViewBox` keeps the plan in
place and exports of different layers overlay.

`legend.ts` adds an optional `#legend` panel (X5): `planLegend` derives what
the sheet actually carries — the exported circuits that draw a wire (`wireEnds`,
the test the wire groups use) with their ratings, the
device types placed with their counts, the wall colours drawn — and
`legendSize` measures the panel from character counts alone (no DOM), so
`planViewBox` can reserve its column before anything is serialized and PNG
rasterizes it at the plan's own scale. `exportLocale.ts` holds the editor's
own words in English and Québec French; user text (circuit names, labels) is
never translated, and French device names come from the catalog's `legendFr`.
`svgPrimitives.ts` carries the escaping, rounding and pictogram-shape
rendering both builders share. `pngExport.ts`
rasterizes that same SVG string on an offscreen canvas (capped ~16 MP; the
dialog sizes the image beforehand with the same `planViewBox` and `measurePng`,
and `largestPixelsPerFoot` gives the scale that fits), and
`jsonExport.ts` round-trips the raw `PlanDocument` — so all three exports share
one geometry source. Dimensions round to the plan's own precision, else to the
`defaultPrecisionIn` option: `ExportDialog.vue` passes the app preference, since
headless code cannot read it, and the plan CLI leaves it at 1/8″.

### Editor store: commands, undo/redo, transactions

All document changes flow through `editorStore.mutate(command)`.
`EditorCommand` is a discriminated union — `setViewport`, `setUnderlay`, and
`add/update/remove` per element kind — defined with the primitive
`applyCommand`/`invertCommand` in `frontend/src/engine/commands.ts`.

The rules that keep an edit consistent live in the **plan engine**,
`frontend/src/engine/planEngine.ts`: pure functions with no Vue, Pinia or
persistence, so they run outside the editor too.
`executeCommand` applies cascade rules (removing a wall removes its openings
and attached devices, frees the guides and dimension ends anchored to it, and
leaves the other walls of its corners joined;
removing a device removes its control links and its wires, or with
`wires: 'reconnect'` bridges each circuit around it first via
`planWireBridges` in `utils/wireBridging.ts`; `removeWall` takes the same option
and bridges around all the wall's devices as one set. `engine/deviceRemoval.ts`
says which devices and wires a deletion takes along, and the editor store holds
the delete back until the user picks when there are any such wires (spec W5, see
`WireDeleteChoice.vue`);
removing a circuit removes its wires) and the wall constraint step, and
returns the primitive commands applied with their inverses. A command that can
move a device (`updateDevice`, or a wall edit with its constraint step) also
rewrites the control points of every wire whose endpoint moved, by the
similarity transform taking the old endpoint pair to the new one (spec W3,
`followEndpoints` in `utils/geometry/wires.ts`), in the same undo step. The
caller opens one `EditGesture` (`beginGesture`) per transaction and passes it to
every command: it holds the document at the transaction's start, each wire's
shape then, and the walls as they were before the current run of edits of the same
walls, which makes a drag path-independent
([WALL_NETWORK.md](WALL_NETWORK.md#5-constraint-solver-document-level));
`applyBatch` uses one for its whole batch. When the transaction closes, `settleRelations` drops the joints the
gesture's own wall edits pulled apart and records those its final geometry
implies ([WALL_NETWORK.md](WALL_NETWORK.md#10a-breaking-a-relation)). The store
wraps a compound edit in a single transaction and calls `settleRelations` when
the transaction commits.

Walls moved together go in one `updateWalls` command (a body drag or a nudge of
several walls). The engine applies one `updateWall` per wall, then runs the
constraint step once with all of them held in place, so each ends up exactly
where the command puts it. One command per wall would solve in between, tilting
the walls still waiting for their turn and sliding what stands on them
([WALL_NETWORK.md](WALL_NETWORK.md#5-constraint-solver-document-level)).

Two commands have no primitive reading at all: `splitWall` and `joinWalls`
(spec S3). `engine/wallSplitJoin.ts` plans each one — `planSplitWall` /
`planJoinWalls`, pure — into primitives (`updateWall`, `addWall`/`removeWall`,
`removeJoints`/`addJoints`, `updateOpening`, `updateDevice`, `updateGuide`,
`updateDimension`) that move nothing that is drawn: attachments and dimension
anchors are re-addressed to the piece and segment that contain them, relations and guides naming the wall are rewritten
with ids re-derived from their new parties, and the split point gets the corner
the coincidence pass would derive there, so the commit-time adoption finds
nothing to add. A join on a straight run also drops the vertex the walls met at
(`engine/wallStraightening.ts`), so it undoes a split, unless something depends
on that vertex. A plan that would change the drawing is refused with a reason
instead, which the engine reports in `EngineResult.refusals` and the UI shows
before the click (the rules are in
[WALL_NETWORK.md](WALL_NETWORK.md#12-split-and-join)). The new wall's id rides
in the command (`newWallId`), as a reconnect's bridge wire ids do, so the
engine stays deterministic.

Segment lengths and locks (spec S3b) are whole-wall `updateWall` commands, and
`engine/wallSegments.ts` holds the rule that builds them: `editSegmentLength`
parses a typed length and runs `setSegmentLength`, returning the edited wall or
a worded refusal with the locks in the way; `setSegmentLock` and
`setAllSegmentLocks` return the same wall object when nothing changes, so
callers record no empty undo step. `WallInspector.vue`, the canvas typing in
`useSelectTool` and `WallSegmentMenu.vue` all go through it. Refusals from the
Inspector and the canvas meet in `useSegmentRefusal.ts`, which shows the message
in the Inspector and flashes the locks on the canvas.

`engine/labelSize.ts` bounds a typed label size (spec S7). The schema puts no
bound on `size_in`, so a plan may hold a size outside them; `LabelInspector.vue`
shows it as is.

Undo/redo is **command-based with inverses computed at apply time** (not
snapshots): each history entry stores the applied commands and their
inverses; undo replays inverses in reverse. History is capped at 100 entries
(spec E3). `beginTransaction`/`commitTransaction` coalesce a gesture (e.g. a
drag's stream of `update*` commands collapses to the final one) into one
undo step, without the walls and wires that followed and came back;
`abortTransaction` replays inverses immediately (used by Esc).
Viewport changes are saved but never recorded in history — plan-settings
commands (`setThicknessPresets`, `setDisplayPrecision`, `setPresetList`)
follow the same pattern. `setDeviceDefaultLoad` is the exception: it can
rewrite devices, so it is undoable.

A device with `load_w: null` resolves its type's default live, so writing
`catalog_defaults` alone would change devices already placed (spec §5.9 tier 2
forbids it). `engine/deviceDefaults.ts` plans the two commands around that:
`setDeviceDefaultLoad` first writes the load each such device draws now as its
own `load_w`, then the default (a value equal to the catalog's is stored as no
default); `applyDeviceDefaultLoad` clears the `load_w` of the devices drawing
`fromLoadW`, or of all of them, so they take the default. `devicesAtOtherLoads`
counts what applying would change, for `DeviceDefaultsPanel.vue`. A kept load is
an ordinary override: the document does not record where it came from.

`setPresetList` generalizes the wall-thickness-presets idea to any named,
per-plan option-button list (spec §5.9 tier 2):
`frontend/src/utils/presetLists.ts` resolves a list's effective values
(`resolve`, falling back to built-in defaults when the document has no entry
for that name) and grows it with a newly committed value (`withValue` —
ascending, de-duplicated within a small tolerance, capped at
`MAX_PRESET_LIST_SIZE` by dropping the entry farthest from the new one).
`OpeningToolOptions.vue` and `StairsToolOptions.vue` call it whenever a typed
custom width isn't already a preset.

Selection is a `Map<'kind:id', ElementRef>` in the same store, pruned
automatically when elements disappear. The store also holds the circuit
editing session (`activeCircuitId`, `isolatedCircuitId`) and the device
clipboard. The **active tool is not store state** — it lives in
`EditorPage.vue`.

### Autosave

Also in the editor store: every mutation schedules a debounced save (2 s).
`saveNow` PUTs `{revision, document}`; success adopts the server's
incremented revision. `saveState`/`saveError` drive the saved/saving
indicator in `EditorTopBar.vue`. `flushPendingSave()` runs on page unmount so
navigating away never loses the tail edit. Re-entrancy is handled with a
dirty flag: edits made mid-save trigger a follow-up save.

**Outside changes.** Another client may save the open plan: the plan CLI, or
another tab of the browser build. `useOutsideChangeWatch` calls
`checkForOutsideChange` every 2 s while the tab is visible, and at once on
window focus or when the tab becomes visible. The check reads only the plan's
revision (`GET /api/plans/{id}/revision`; the metadata row alone in
IndexedDB). Revisions only grow, so a revision at or below the editor's own is
its own save, or a reading that crossed it, and is ignored; so is anything
read while one of the editor's own saves is in flight. A newer revision with
nothing unsaved here is loaded at once (`outsideChange` becomes `reloaded`,
and `OutsideChangeNotice.vue` says undo history starts over). With unsaved
edits, nothing is replaced: autosave stops, `outsideChange` becomes
`conflict`, and the notice asks which version wins. `resolveOutsideChange`
loads the other version (discarding the edits) or saves this one over it. A
409 on save lands in the same conflict rather than reloading, so a save that
loses a race never drops what the user just did. The notice sits in the top bar
beside the save state (which reads "not saved" during a conflict), inside the
bar's fixed height, so it comes and goes without moving the canvas.

### Tool system

Three pieces:

1. **Registry** — `frontend/src/components/editor/tools.ts` defines `ToolId`
   and the ordered `TOOLS` array (name, single-key shortcut, Lucide icon).
   `ToolRail.vue` renders it; `ShortcutOverlay.vue` derives its listing from
   it; `useToolShortcuts` binds the keys (ignoring typing targets and keys
   claimed by an active tool's input buffer).
2. **Headless composables** — one per tool
   (`frontend/src/composables/use<Tool>Tool.ts`). Each is a pure state
   machine: it receives reactive inputs (walls, snap settings,
   pixels-per-inch) and a `commit` callback, and exposes a conventional
   interface — `setCursor`, `onClick`/`onPress`/`onRelease`,
   `handleKey(key): boolean`, `setAlt`, `deactivate`, and a computed
   `preview`. Tools never touch the store; `commit` is wired to
   `editorStore.mutate` by the page. (`useSelectTool` is the exception — it
   drives drags/transactions through a narrow `SelectToolStore` interface.
   It also owns the active segment (S3b), session state that a typed length and
   the segment menu act on: the segment last pressed on the sole selected wall,
   reset by a synchronous watcher when the selection, the wall's vertex count or
   its closedness changes, since any of these renumbers segments.
   Its Ctrl/Cmd-drag duplicate (D3) opens the drag's transaction, adds the
   copies made by `copyDevice` in `engine/deviceCopy.ts`, which paste and
   Ctrl+D also use, then runs the ordinary device drag on them; aborting that
   transaction is what removes them.)
3. **Composition root** — `frontend/src/pages/EditorPage.vue` instantiates
   every tool, holds `activeTool`, and dispatches canvas events to the active
   composable (`switch (activeTool.value)` in `handleCanvasPress` etc.).
   Previews flow back out as computed props into overlay components
   (`WallToolOverlay.vue`, `DeviceToolOverlay.vue`, `SelectionOverlay.vue`)
   rendered in the canvas slot.

Two picks are armed from the Inspector rather than the rail, and take the next
canvas click before any tool does: a switch's control-link target (spec D6) and
a wall's split point (`useWallSplitPick.ts`, spec S3; also armed with
<kbd>K</kbd> under Select, Esc cancels). The split pick previews the cut in
`WallSplitOverlay.vue` and says in the Inspector, before the click, when the
engine would refuse it. <kbd>J</kbd> and the Inspector's "Join walls" merge two
selected walls; both letters live in `WALL_ACTION_KEYS` (`tools.ts`), which a
test keeps clear of every tool and mode letter.

The full add-a-tool checklist is in
[RECIPES.md](RECIPES.md#add-an-editor-tool).

### Snapping and typed input

`useSnapping` is the shared snap engine (pure): priority is chain-close →
the nearest wall point (endpoint, visible face corner at a wall end or a bend,
midpoint, guide crossing) → guide line → wall surface → projection onto a wall
reference line (producing the attachment used for T-junctions) → alignment
guides → 45° angle constraint →
grid (the `gridSizeIn` preference, 10 px threshold). Alt disables only angle +
grid. The tools that round their own lengths and offsets read the same pitch
through `gridSizeOf`, and `ViewportCanvas` draws it. Results
carry a marker kind and optional guide ray that tools pass through their
previews so overlays can visualize the snap *before* the click (E6). Snap
toggles persist to `localStorage` via `useSnapSettings`.

Typed exact input ("the keyboard is the tape measure"): tools with length
input keep an `inputBuffer` ref fed by `handleKey` (chars matching
`isBufferKey` — digits, `'`, `"`, `/`, `.`, space), parsed by
`parseFeetInches` (`frontend/src/utils/units.ts`) on Enter. `EditorPage`
aggregates the active tool's buffer into the status bar echo
(`EditorStatusBar.vue`).

Temporary dimensions (S2a) put the same buffer to a second use: an exact
offset. The wall tool routes typing by state — before the first vertex, with
the pending point on a host wall (surface or projection snap), it is an
**offset along the host**: the chips show, typing freezes the pending point,
<kbd>Tab</kbd> picks the chip side (instead of cycling the reference side) and
Enter places the first vertex so that chip reads the value. Once the chain has
started it is the **length** of the next segment and <kbd>Tab</kbd> cycles the
reference side again — a chain end landing on a host is placed by its snapped
direction, and an offset there would break the angle. The select tool takes
offsets while dragging a segment, sliding a device, or dragging a vertex that
stands on a host wall (`hostContactAt`). The last keeps the host the vertex
stood on when the drag started: within `SNAP_THRESHOLD_PX` of that line,
`constrainedVertexOnLine` picks the position, since the ordinary angle-preserving
candidates are almost never on the host. Segment and host-offset chips measure
from the near face of the wall being dragged or placed by default; <kbd>A</kbd>
(`DIMENSION_ANCHOR_KEY`) or a click on a chip cycles near face → reference
line → far face. A chip is clickable only while its point is frozen (wall
tool, offset typed), since a live chip moves with the cursor;
`TempDimensionChips.vue` renders every chip set, tinted by the face it
measures from (S1a).

### Clamped attachments

An opening, a wall-mounted device or a `segment` dimension anchor whose segment
became too short is drawn clamped onto it, while its stored `t` stays as it was,
so nothing is lost if the segment grows back (REQUIREMENTS §4.2).
`engine/clampedAttachments.ts` lists them from the document alone:
`findClampedAttachments` compares each stored `t` with the clamp the geometry
draws (`clampOpeningT`, `clampSegmentT`), ignoring differences under 1/16", and
marks `does_not_fit` what has no valid position (an opening wider than its
segment, a device on a segment with no length). `planAcceptClamp` builds the one
update that stores the drawn position. No other edit stores it for the user: a
split, a join and a new opening width carry the stored position along, so what
was clamped stays listed. A join that reverses a wall turns a `t` past the end of
a segment into one before its start, below 0.

The editor store memoizes the list as `clampedAttachments` on the identity of
the four collections it reads rather than on `documentVersion`, which every pan
frame bumps. `EditorStatusBar` shows its count, `ClampedAttachmentsPanel` (in the
Structure overview) the entries, and the plan CLI prints the same findings.

### Client-side circuit validation

`frontend/src/utils/circuits.ts` mirrors the backend service exactly — same
BFS connectivity from the sources (`isSourceType`, the client's copy of the
`is_source` catalog flag), same load precedence, same 80 % warning
threshold — and `useCircuitValidation` recomputes it per `documentVersion`
tick. It feeds the Circuits panel rows, the warning badge count, and circuit
isolation highlighting. If you change validation logic, change **both**
implementations (and their tests: `tests/core/services/` and
`frontend/tests/utils/circuits.test.ts`). `tests/fixtures/circuit_validation/`
is the cross-language contract: each JSON fixture holds a document and its
expected `PlanValidation`, and both
`test_circuit_validation_service.py::test_validate__against_shared_corpus__matches_expected_result`
and `frontend/tests/utils/circuitsCorpus.test.ts` parametrize over every file
in that directory, so a rule added to only one implementation fails the other
suite. Add a new fixture whenever you add a rule to either side.

Everything that needs the reverse mapping — device → its circuits — reads it
from `frontend/src/utils/circuitMembership.ts`, a deliberate sibling of the
pinned mirror rather than an addition to it: `circuitsByDevice(validation,
circuits)` only *consumes* a `PlanValidation`, inverting the per-circuit
`connected_device_ids`/`floating_device_ids` into a device-major map in document
order (a floating device IS on its circuit — the panel's amber warning is what
says it does not reach a source). `deviceCircuitColor(device, membership)` is
the one colour rule the canvas and the SVG export share: first circuit in
document order, `null` for a source or a device on no circuit.

### Two persistence backends

Everything above the port seam is backend-agnostic. `persistence/ports.ts`
declares `PlansPort` and `AssetsPort`; `persistence/plans.ts` and
`persistence/assets.ts` pick an implementation from
`import.meta.env.VITE_PERSISTENCE` **at build time** (the comparison is written
inline at each of those two sites on purpose, so Rollup can drop the unused
subtree — the REST bundle contains no `indexedDB` at all):

| Build | Command | Adapter |
|---|---|---|
| REST (default) | `npm run build` | `persistence/rest/` → the FastAPI backend |
| Static | `npm run build:browser` | `persistence/browser/` → IndexedDB, no server |

Like client-side circuit validation, this is the same rule living in two
languages: `persistence/browser/` reproduces `PlanService` — the same revision
arithmetic, the same statuses (404, 409 on a stale revision, 409 on a
permanent-delete of a live plan), the same repair-and-back-up read — because
callers branch on those statuses and cannot tell the adapters apart. Change a
rule on one side, change it on the other. `tests/fixtures/plan_migration/` is
the cross-language contract for the read side: each fixture holds a document
and the document it must read forward to, and both
`tests/core/test_plan_migration_corpus.py` and
`frontend/tests/schema/planMigrationCorpus.test.ts` parametrize over every file
in that directory, so a migration added to only one implementation fails the
other suite.

Two concerns the browser build owns alone, because they have no server-side
counterpart:

- **Quota.** A `QuotaExceededError` maps to `ApiError(507)` with a message
  naming an action the user can take (`persistence/browser/idb.ts`;
  `withQuotaMessage` lets a non-plan write say what it was actually storing).
  It reaches the user through the surfaces that already exist:
  `editor.saveError`, rendered by the autosave-failure strip in
  `EditorPage.vue`, `useUnderlayImport`'s error ref, and the home page's.
- **Orphan assets.** The backend never deletes an asset, because disk is cheap;
  the browser must, or a re-imported underlay leaks tens of megabytes of shared
  quota forever. `persistence/browser/assetGarbageCollector.ts` sweeps after a
  permanent plan delete and as a retry-once recovery on a quota-failed upload.
  Read its docstring before touching it: every uncertainty resolves to "keep the
  image", because deleting a referenced one destroys a traced photo that no
  undo, reload or export brings back.

### The plan CLI

`frontend/cli/` is a second client of the same code, run under Node by `tsx`
(`npm run plan`): it lists, shows, validates, renders and edits plans without
a browser, for scripts and for Claude ([RECIPES.md](RECIPES.md#edit-a-plan-from-the-terminal)
has the usage, [PLAN_ENGINE_CLI.md](PLAN_ENGINE_CLI.md) the design). Every
edit goes through `editPlan` (`cli/editPlan.ts`): load (the REST adapter,
pointed at an absolute URL with `setApiBaseUrl`, or a plan file read by
`parsePlanJson` exactly as the editor imports it), `healJoints` as the editor
does on open, `applyBatch` as one transaction, then a read-back through
`readPlanDocument` that refuses any result the reader would have to repair,
and the save. `validate`, `show` and the report after an edit list the circuit
findings and the clamped attachments; neither changes the exit status. `render` runs `buildPlanSvg` and rasterises with resvg.

What makes this possible is that the editing rules live in headless modules:
`engine/`, `schema/`, `types/`, `utils/`, `devices/` and the SVG export import
no Vue, Pinia, API client or persistence and touch no browser global, which an
ESLint block enforces; `tsconfig.cli.json` type-checks the CLI against Node's
libraries alone. Commands from outside the editor are validated by
`engine/commandSchema.ts`, which fails the build when an `EditorCommand`
variant or field has no schema; `apply` also refuses a value the document
schemas would repair or a field they would drop.

A batch is written against a copy of the plan that may be minutes old while
the plan stays open in the editor, and its commands carry whole elements, so
applying it blindly would overwrite whatever changed in between. `apply`
therefore takes the batch's base (`--base`, the output of `show --json`; an
inverse file carries its own) and `checkAgainstBase` (`engine/baseCheck.ts`)
runs the batch on both the base and the current plan. It refuses the edit
when an element either run changes (cascades included), or one those name,
differs between the base and now; edits elsewhere are kept, and the view
never conflicts. A device whose load changes only through the default it
follows counts as changed: an inverse file replays `setDeviceDefaultLoad`
without its rule, and would otherwise alter a device placed since. `--force`
skips the check. The revision check on save still covers the moment between
load and save.

### Stores overview

| Store | Scope |
|---|---|
| `stores/editor.ts` | The open plan: document, history, selection, autosave, circuit session, clipboard; the memoized derived geometry (`wallNetwork`, `guideLines`, `resolvedDimensions`, `clampedAttachments`) |
| `stores/plans.ts` | Home-page plan list (summaries, CRUD, thumbnail document cache, JSON import) |
| `stores/layers.ts` | Session-only layer visibility and locks (visible and locked booleans for structure/devices/annotations/guides + the hidden-circuit id set per axis, wires and devices). `utils/planLayers.ts` maps element kinds and tools to these layers; a hidden or locked layer's elements leave the selection and are skipped by the select tool |
| `stores/preferences.ts` | App-wide preferences (spec §5.9 tier 1): default display precision, grid size, which collapsible sections are open (the "More" of every element inspector, `InspectorMore.vue`, shares one state). One `localStorage` key each; a missing or unusable value reads as the default |
| `stores/deviceMru.ts` | Most-recently-used device types for the picker (`localStorage`, capped at 6) |

## Testing

Backend tests (`tests/`, pytest, `asyncio_mode = "auto"`) mirror the source
layout. API tests run the real app over `httpx.AsyncClient` +
`ASGITransport` with the DB pointed at `tmp_path` via
`FLOORPLAN_DB_PATH`; repository tests use real SQLite files; service tests
mock repositories with `AsyncMock(spec=...)`.

Frontend tests (`frontend/tests/`, Vitest) focus on composables, stores,
utils and export, with a shared `tests/helpers/planFactory.ts`.

Two **parity guards** are worth knowing about, since they fail on purpose
when the two sides of a contract drift:

- `tests/models/test_device_type.py` and
  `frontend/tests/devices/catalog.test.ts` both assert the device-type count
  (currently 17) and full catalog coverage — adding a device type on one side
  only fails the other side's test.
- `frontend/tests/utils/circuits.test.ts` covers the client-side mirror of
  the backend validation semantics.
