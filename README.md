# Floor Plan Editor

Interactive web editor for residential floor plans and their electrical
layout. The reference use case is digitizing a hand-drawn basement plan:
import a photo, calibrate its scale, trace the walls, place electrical
devices, and wire them into colour-coded circuits fed from the electrical
panel — with real dimensions (feet and inches) and real electrical loads
tracked against breaker ratings.

Single-user, locally hosted.

## Documentation

- [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) — full requirements, user
  stories, data model, and design rationale.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — how the system works:
  geometry pipeline, editor state and tools, backend layering, persistence.
- [docs/RECIPES.md](docs/RECIPES.md) — step-by-step guides for recurring
  changes: add a device type, a schema migration, an editor tool.
- [docs/TUTORIAL.md](docs/TUTORIAL.md) — design spec for the in-editor
  interactive tutorial (proposed, not yet built).
- [.claude/CLAUDE.md](.claude/CLAUDE.md) — coding conventions and layering
  rules.

## Features

- **Underlay tracing** — import a JPEG/PNG of a hand-drawn plan, calibrate it
  against a known length, and trace over it at adjustable opacity.
- **Parametric walls** — walls are reference polylines with thickness and
  reference side (centre/left/right); corners mitre exactly, junctions stay
  attached, and typed lengths (`12'6`, `9'0 1/8`) place vertices precisely.
  Per-segment locks let you walk a traced loop with tape measurements and
  push corrections into the still-free walls.
- **Openings, stairs, labels, dimensions** — doors with swing arcs, windows,
  stair runs, room labels, and live-updating dimension annotations.
- **Electrical devices** — a searchable catalog of pictograms (outlets,
  switches, lights, baseboard heaters, panel...). Wall-mounted devices attach
  parametrically to walls and follow them when geometry changes.
- **Circuits and wires** — hand-routed Bézier wires between devices, grouped
  into colour-coded circuits. Per-circuit load tracking (watts and amps
  against the breaker rating, warning above 80 %), floating-device detection,
  highlight/isolate per circuit.
- **Editor UX** — snapping with visual feedback (grid, angles, walls),
  undo/redo, keyboard-first tools with single-key shortcuts, layers panel,
  autosave with optimistic concurrency.
- **Export** — SVG (layered, real-unit coordinates), PNG, and lossless JSON.
- **Demo plan** — a digitized version of the bundled hand-drawn basement plan
  is installed on first run as a showcase.

## Stack

- **Backend**: Python 3.13+, FastAPI, Pydantic v2, SQLite (aiosqlite),
  dishka for dependency injection. Hexagonal architecture (ports & adapters).
- **Frontend**: Vue 3 (Composition API) SPA with TypeScript, Vite, Pinia,
  Tailwind CSS 4. Rendering is a single SVG viewport — the same geometry code
  drives editing and export.

## Getting started

### Prerequisites

- [uv](https://docs.astral.sh/uv/) with Python 3.13+
- Node.js 20.19+ (for Vite 7)

### Install

```bash
uv sync --group dev          # backend dependencies + dev tooling
cd frontend && npm install   # frontend dependencies
```

### Run (development)

Two dev servers, in separate terminals:

```bash
poe api --dev    # backend on http://127.0.0.1:47825 with auto-reload
poe ui           # frontend on http://localhost:5173 (proxies /api to the backend)
```

Open <http://localhost:5173>. On first run the backend seeds the demo
basement plan.

### Run (production)

Build the SPA, then let the backend serve it:

```bash
cd frontend && npm run build   # outputs frontend/dist
poe api                        # serves API + SPA on http://127.0.0.1:47825
```

## Static build

Besides the FastAPI-backed app above, the frontend can also be built as a
fully static site with no backend at all. Plans and underlay images are
stored in the visitor's own browser (IndexedDB) instead of on a server —
each visitor gets a private workspace, and it keeps working offline once
loaded. This is what's deployed to GitHub Pages at
<https://jsleb333.github.io/floor-plan-editor/>, automatically on every push
to `main` (see [.github/workflows/pages.yml](.github/workflows/pages.yml)).

```bash
cd frontend
npm run dev:browser     # local dev server, IndexedDB persistence
npm run build:browser   # production build, outputs frontend/dist
```

Because data lives in a single browser profile, it's tied to that browser —
it won't sync across devices and can be lost if site data is cleared.
Use JSON export regularly to keep a durable copy of a plan.

## Configuration

Settings are loaded from environment variables prefixed with `FLOORPLAN_`
(see [backend/app/settings.py](backend/app/settings.py)):

| Variable | Default | Purpose |
|---|---|---|
| `FLOORPLAN_DATA_DIR` | `data` | Directory for stored assets (underlay images) |
| `FLOORPLAN_DB_PATH` | `data/floor_plan.db` | SQLite database file |
| `FLOORPLAN_FRONTEND_DIST` | `frontend/dist` | Built SPA to serve in production |
| `FLOORPLAN_MAX_ASSET_SIZE_BYTES` | `31457280` (30 MiB) | Upload size limit for underlay images |
| `FLOORPLAN_SEED_DEMO_PLAN` | `true` | Install the demo plan when the database is empty |

## Development

### Commands

```bash
poe check        # lint + typecheck + test (run before committing)
poe lint         # ruff check
poe format       # ruff format
poe typecheck    # ty check
poe test         # pytest

cd frontend
npm run lint     # eslint
npm run format   # prettier
npm run test     # vitest
npm run plan -- --help   # plan CLI: show, validate, render and edit plans (docs/RECIPES.md)
npm run build    # type-check (vue-tsc) + production build
```

### Project structure

```
backend/
  api/           # FastAPI routes (thin) + Pydantic schemas
  core/          # Business logic: services, plan migration
  interfaces/    # ABC interfaces (ports)
  models/        # Pydantic domain + persistence models
  infra/         # Adapters: SQLite plan repository, file asset repository
  app/           # Composition root: settings, Dishka container, app factory,
                 # demo-seeding startup task + bundled demo plan and photo

frontend/src/
  api/           # Fetch client, one module per domain
  types/         # TypeScript domain types mirroring backend schemas
  pages/         # Route-level components (plans home, editor)
  components/    # Editor canvas layers, tool overlays, panels, inspectors
  composables/   # Editor behaviours (viewport, snapping, tools, validation)
  stores/        # Pinia stores (plans, editor, layers)
  utils/         # Pure utilities, incl. the shared geometry module
  export/        # SVG / PNG / JSON export
  devices/       # Device catalog + pictogram registry

tests/           # Backend tests (pytest), mirroring backend/ layout
frontend/tests/  # Frontend tests (vitest), mirroring frontend/src/ layout
```

How these pieces fit together is documented in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); coding conventions (hexagonal
layering, DI rules, code style) in [.claude/CLAUDE.md](.claude/CLAUDE.md).

### API surface

The REST API doubles as the app's automation surface (fixtures, integration
tests, programmatic plan generation). All routes are under `/api`;
interactive docs at `/docs` when the backend is running.

| Method & path | Purpose |
|---|---|
| `GET /api/plans` | List plans (metadata summaries) |
| `POST /api/plans` | Create a plan |
| `GET /api/plans/{id}` | Full plan document |
| `PUT /api/plans/{id}` | Replace document (autosave; optimistic concurrency via revision) |
| `PATCH /api/plans/{id}` | Update plan metadata (e.g. rename) |
| `POST /api/plans/{id}/duplicate` | Duplicate a plan |
| `POST /api/plans/{id}/archive` / `restore` | Soft delete / restore |
| `DELETE /api/plans/{id}` | Permanent delete (requires archived state) |
| `GET /api/plans/{id}/validation` | Circuit loads, over-capacity, floating devices |
| `POST /api/assets` / `GET /api/assets/{id}` | Upload / serve underlay images |

SVG/PNG/JSON export happens client-side; there are no export endpoints.
