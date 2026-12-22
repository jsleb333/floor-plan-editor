# Wall network — design

Status: **all phases landed** (0–4) — the `network/` module, the canvas
and export drawing from it, and connectivity now stored on the document (schema
v8). Supersedes the ad-hoc T-junction handling (`Wall.junctions` and
`junctionTrim.ts`). Written against schema v7; lands as schema v8.

## 1. The defect

Walls of different thicknesses that meet do not form one body: surfaces do not
line up, and overlapping bodies show each other's outline strokes as small
seams. Both symptoms have one cause.

**Connectivity is expressible in only two narrow forms today:**

1. _Implicitly, by being in the same chain._ `offsetPolyline` mitres
   consecutive segments of one wall — exact, at any angle, unequal thickness
   irrelevant, because it is all one wall.
2. _Explicitly, by a one-way T record._ `Wall.junctions` is written only by the
   wall tool, only for "I ended in the middle of another wall", and resolved
   only at paint time by `trimEndpointToHostFace`.

Everything else — two separate walls meeting at a corner, three walls at a
point, a partition flush with a shell, a crossing — has **no representation**.
Whether a corner comes out right depends on whether the user happened to draw
both walls in one chain.

Three consequences show this is structural rather than a missing case:

- **The document disagrees with the drawing.** The trim is paint-only, so a
  partition ending on a 12" shell is _stored_ 6" longer than it is drawn.
  Everything parametric hangs off the stored spine — `Opening.t`,
  `DeviceAttachment.t`, `parallelFaceGaps`, hit-testing — so openings and
  devices are addressed along a line longer than the wall on screen.
- **The trim is duplicated outside the geometry module** (`WallsLayer.vue`,
  `svgExport.ts`) even though that module is documented as the single source of
  derived geometry. Duplication outside it means the pipeline lacks a stage.
- **`MAX_TRIM_FACTOR`** — "if the host is farther than two thicknesses, assume
  the record is stale and ignore it" — is a stored-record-vs-derived-geometry
  inconsistency covered by a heuristic. Any patch inherits it.

## 2. Principles

1. **The stored spine is where the wall is.** No consumer needs a correction
   pass to learn the truth.
2. **Constraints edit the document; derivation only computes faces.** A
   relation that must move a wall moves the _stored_ spine, as part of the edit
   command. Nothing is relocated at paint time. The renderer's output therefore
   differs from the document by at most mitre-local amounts.
3. **Topology is stored; geometry is derived.** Joints carry identity and
   intent, never a cached coordinate that can go stale.
4. **One resolved object, all consumers.** Renderer, export, snapping, guides,
   dimensions, devices and hit-testing read the same derived network, so a
   guide cannot pass through a corner that is not drawn.
5. **Coincidence is a checkable invariant** — and derivable from geometry, so a
   plan with no joint records can be healed (this doubles as the v8 migration).

Consequence worth stating plainly: any bug afterwards is either in the
constraint solver (document wrong) or the geometry resolver (drawing wrong),
never in the gap between them, because there is no gap.

## 3. Storage (schema v8)

`Wall` loses `junctions`; `PlanDocument` gains `joints`. A joint is a relation
between wall parties, as a discriminated union — each variant carries exactly
its own fields rather than a god-node with optional arrays.

```ts
/** A wall surface, named in drawing-direction terms (as `WallReference`). */
type WallSide = "left" | "right";

/** One wall end participating in a joint. */
interface WallEndRef {
  wall_id: string;
  end: "start" | "end";
}

/** A wall body a joint passes through (tee, cross). */
interface WallBodyRef {
  wall_id: string;
  segment_index: number;
}

type Joint =
  /** Spines meet at one point; 2..n ends. Faces resolve by angle order. */
  | { id: string; kind: "corner"; ends: WallEndRef[]; rule: "miter" | "square" }
  /** One end abuts another wall's body; the host is unaffected. */
  | { id: string; kind: "tee"; end: WallEndRef; host: WallBodyRef }
  /** Two surfaces are declared to be one surface. Spines are parallel-offset. */
  | {
      id: string;
      kind: "flush";
      a: { ref: WallEndRef; side: WallSide };
      b: { ref: WallEndRef | WallBodyRef; side: WallSide };
    };
```

`corner` and `tee` are topology: they assert coincidence, which the solver
maintains and a validator can check. `flush` is the only kind that can offset a
spine, and it is the kind that makes surfaces line up at unequal thickness.

`Opening` and `DeviceAttachment` keep their `(wall_id, segment_index, t)` form
unchanged — their meaning becomes _correct_ rather than different, because the
spine they measure along is now honest.

## 4. Geometry resolver (pure, derived)

`utils/geometry/network/`:

| Module               | Role                                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------- |
| `wallGraph.ts`       | Builds the incidence graph from `walls` + `joints`; queries (joints at a wall end, walls at a joint) |
| `joinResolver.ts`    | One joint + its parties → the local face geometry. The case table below, and nothing else            |
| `faceCorners.ts`     | The corners a wall's surfaces make at its own bends, and which segment a wall leaving one butts against |
| `endCorners.ts`      | The same choice at the corner between separate walls (§6)                                            |
| `networkGeometry.ts` | `resolveWallNetwork(walls, joints) → ResolvedNetwork`                                                |
| `coincidence.ts`     | Derives joints from geometry (bootstrap / heal / migration)                                          |
| `standingRelations.ts` | What the geometry still bears out of a joint once its walls have come apart (§10a)                 |

`offsetPolyline`'s existing join logic is _absorbed_ by `joinResolver`: a chain's
interior vertex is the same case as "two ends mitre", so there is one
implementation of mitring rather than two.

### Case table

| Relation           | Condition                                       | Resolution                                                                                                                                                    |
| ------------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| corner, 2 ends     | spines meet, directions not parallel            | pair left-with-left and right-with-right by angle order; each face pair meets at the intersection of its face lines; bevel past the 4× mitre limit (as today) |
| corner, 2 ends     | spines meet, directions anti-parallel           | square caps on both; no mitre point exists                                                                                                                    |
| corner, n ends     | spines meet                                     | sort incident directions by angle; mitre each adjacent pair; every wall's two faces receive exactly one mitre each                                            |
| flush continuation | surfaces declared collinear on side S           | the two flush faces emit as one polyline with no join artifact; the opposite-side step is capped square, perpendicular to the shared direction                |
| tee                | end abuts host body                             | the end is clipped to the host's near face line; the host's own geometry is untouched                                                                         |
| tee + flush        | end abuts host **and** shares a surface with it | tee clip, plus the shared surface continues unbroken                                                                                                          |
| cross              | body crosses body, no end involved              | bodies overlap; resolved by painting connected walls as one fill (§7)                                                                                         |

### Output

```ts
interface ResolvedEnd {
  /** Spine terminus after resolution. */
  spine: Point;
  /** The two face termini — the visible corners of this end. */
  leftFace: Point;
  rightFace: Point;
  joint_id: string | null;
}

interface ResolvedWall {
  wall_id: string;
  /** Faces walked in drawing direction, joins resolved. */
  left: Point[];
  right: Point[];
  /** Closed rings for fill — what the renderer paints. */
  rings: Point[][];
  ends: { start: ResolvedEnd; end: ResolvedEnd };
  /** Visible corners at the wall's own bends (§6). */
  corners: readonly FaceCorner[];
}

interface ResolvedNetwork {
  walls: ReadonlyMap<string, ResolvedWall>;
  /** The single anchor set for S1e (§6), classified and deduped. */
  anchors: readonly NetworkAnchor[];
  /** Face segments as snap targets — surface snapping (§5). */
  faces: readonly FaceSegment[];
}
```

Computed once per document version and cached (the existing per-wall
`WeakMap` in `WallsLayer.vue` generalizes to one network-level cache keyed on
`documentVersion`).

## 5. Constraint solver (document-level)

`utils/geometry/network/constraintSolver.ts` — pure: document in, document out.
Invoked by edit commands in the editor store, never by render.

- **Input**: the document plus the wall ids the user just changed (seeds). An
  edit holds all its seeds in place, also relative to one another, so walls moved
  together (`updateWalls`) keep the positions the edit gave them and only the
  walls outside the set follow. Healing a plan on open seeds every wall and holds
  none (§9a).
- **Propagation**: breadth-first from the seeds over the joint graph. Each joint
  satisfies itself by adjusting the _other_ party minimally — perpendicular
  spine offset for `flush`, endpoint move for `corner`/`tee`. A corner of three
  walls or more brings all the others along. A tee's host never moves to suit
  the end that butts against it, so pulling that end off breaks the tee (§10a).
- **Repeated edits**: a drag issues one edit per pointer move. Consecutive edits
  of the same set of walls in one gesture replace one another: each is solved from
  the walls as the first of them found them, with the edited walls at their latest
  edit, and a follower that no longer has to move gets its wall from back then, as
  is. The result thus depends on where the drag starts and ends, not on its route.
  Solving from the previous frame instead lets a T's end slide along a host that
  tilts on the way, for good. The run ends as soon as the set of edited walls
  differs or anything else changes a wall or a joint (a split, a deletion, an edit
  of a wall that had followed); the next edit starts from the walls as they are
  then. So a CLI batch editing A, then B, then A applies them one after the other,
  and no wall goes back past an edit in between (`RepeatedWallEdit` in
  `planEngine.ts`).
- **Relations already apart** when the edit's gesture starts are left out: they
  pull nothing (§10a).
- **Termination**: each joint is satisfied at most once per pass; at most two
  passes, then the edit reports `unsatisfiable` (an over-constrained loop of
  flush relations) and is refused with a status-bar message rather than
  looping. Deterministic, explainable, no numerical solver.
- **Locks**: `locked_segments` (S3b) are barriers — propagation stops and
  reports `blocked`, reusing `chainEdit`'s existing `ok`/`blocked`/`misclosure`
  vocabulary.
- **History**: one propagation is one undo entry; the existing history
  composable snapshots the whole document, so this needs no change.

This solver is also what finally delivers two things the spec promises and the
code does not: S3's "connected walls stay connected" under drag, and thickness
edits propagating to everything joined.

## 6. Authoring changes

**Snapping.** Targets gain `ResolvedNetwork.faces` (surfaces) and face corners.
This subsumes the capture-radius problem — pointing at a thick wall's visible
surface works because the surface _is_ a target, not because the tolerance was
widened to reach an invisible centreline.

On a surface snap the wall tool stores the honest spine and records the joint.
The one genuine wrinkle: at the **first** vertex the wall's direction is not yet
known, so which side is `left` cannot be decided. Resolution: the pending point
rides the surface, and the joint's `side` is fixed on the second click, when the
direction exists. No guessing, no post-hoc correction.

**Corners at a bend.** `ResolvedWall.corners` (`faceCorners.ts`) lists the
corners a wall's surfaces make at its own bends, a ring's vertices included; the
corners at free ends stay on `ends`, since joints move them. A vertex on a
straight run and a corner buried in another wall's body are left out. Past the
mitre limit the convex side has two corners, the ends of its bevel, each on one
segment; the concave side has none, its offset points lying inside the body. A dimension
end placed on one names its vertex (`face_corner`, ARCHITECTURE "Dimension
anchors") and stays on it.

A bend has no terminus to continue, so a wall started or ended there records a
`tee` on one of the segments meeting there: the one whose surface the new wall
faces most squarely, known once its direction is (`cornerHostSegment`). The
endpoint is exactly on the corner and the T holds from the start. What the T does
not say is that the end belongs at the CORNER: when the host slides along that
surface, or thickens, the end keeps its place along it, like any other T. A wall
facing neither surface (along one, or back through the body) records nothing.

The mitred corner between **separate walls** works the same way: the T goes on the
wall the new one faces most squarely, among those whose surface stops at that
corner, on its segment ending there (`endCornerHost`). Nothing is continued flush
there, since the surface turns instead of stopping: a wall leaving square to the
mitre line used to be recorded flush, which was false from the start and set its
end back from the corner. A free end, a straight run and an end butting against a
body are not such corners and keep the flush rule alone.

An end at an inner corner is equally near both segments, so the coincidence pass
may name the other one. Adoption (`adoptRelations`) therefore skips a derived T
when the end already has a T, on that host or on a wall turning away at a corner
with it, that holds and that it still stands on; two would pull the end two ways and tilt the wall. An end at an OUTER corner is
past the extent of both segments, so re-deriving joints from geometry alone (§9)
does not find that T.

**Editing.** The select tool's vertex and segment drags create and maintain
joints through the same solver. Today they drop attachments entirely
(`useSelectTool.ts` takes `.point` and discards the rest), which is why a
dragged corner silently disconnects.

## 7. Rendering

`WallsLayer.vue` and `svgExport.ts` both read the resolved network, and
`junctionTrim.ts` is deleted.

Fill and stroke separate. Each wall's body is **filled** from its own rings and
never stroked; the outline is a **second path carrying only the edges no joined
wall shares** (`mergedBoundary.ts`). An edge is dropped when it coincides with a
joined wall's edge — that is the line between two merged bodies — or when it lies
strictly inside another wall's body. Both tests are exact line arithmetic.

This replaces the union-by-component sketch this document originally carried.
Unioning per component would have needed either polygon booleans or an
`evenodd` path spanning several walls, where a chain overlapping a closed loop's
band cancels to a hole. Trimming the stroke instead needs neither, and it fixes
a case the union would not have: at a T, the host's own surface line has to
BREAK across the partition's base, which is not something a shared fill does.

Selection highlighting stays per-wall — the full outline, drawn over the merged
body, so the user can still see where one wall ends.

## 8. Guides — what changes and why (S1e)

Anchors today are **spine vertices**, classified by scanning `Wall.junctions`
(`anchorAlignment.ts`). Two problems:

- Guides project through points _inside_ wall bodies. On a 12" shell the anchor
  sits 6" from the visible surface, so new walls are aligned to a phantom
  point. At 3½" the error is 1¾" and looks about right, which is why it went
  unnoticed.
- That function's stated invariant — _"T-junction attachment points always
  coincide with the attached chain's end vertex, so the vertices are the
  complete anchor set"_ — **is only true because the trim is paint-only.** Once
  endpoints are honest it is false. The guides do not merely depend on the
  geometry; they depend on the inconsistency being removed. An additive patch
  that corrected endpoints would silently break them.

Under this design:

- Anchors come from `ResolvedNetwork.anchors`, with kinds
  `face-corner` | `spine-end` | `joint`, ranked in that order — visible corners
  outrank invisible ones, because the user aligns to what is on screen. This
  preserves today's endpoint-outranks-junction ordering and inserts face
  corners above both.
- The anchor count roughly triples, so S1e's noise controls need the extra
  ranking axis; the "at most two guides", "nearest wins", collinear-collapse
  and chain-start-outranks-everything rules are unchanged.
- Joint anchors become exact and complete from the graph. Today only the
  butting wall contributes one and the host side contributes nothing.
- A guide is now _guaranteed_ to pass through a corner that is actually drawn.

`docs/REQUIREMENTS.md` needs amending: S1e for the new anchor kinds and
ranking, and S3a's "its reference line or faces" — currently aspirational —
becomes true.

## 9. Migration (schema v8)

No hand-written data mapping and no data loss: the v8 step drops
`Wall.junctions` and rebuilds `PlanDocument.joints` with `coincidence.ts`,
which derives joints from geometry (coincident ends → `corner`, end on a body →
`tee`, collinear surfaces → `flush`). The same function is reusable at runtime
to heal an imported or hand-edited plan, so it is not migration-only code.

Existing stored plans are development fixtures and may simply be reseeded from
`backend/app/demo/basement_demo.json` instead, if that is preferred.

Backend work is model-only — `backend/models/wall.py`, a new
`backend/models/wall_joint.py`, `plan_document.py`, `schemas.py`, and the v8
step in `plan_migrator.py`. The backend computes no wall geometry, so the
resolver stays frontend-only.

## 10. Phasing

| Phase | Work                                                                                                              | Est.       | State |
| ----- | ----------------------------------------------------------------------------------------------------------------- | ---------- | ----- |
| 0     | This document; characterization tests pinning the current defect                                                  | ½ day      | done  |
| 1     | `network/`: graph, join resolver, resolved network, coincidence bootstrap — pure, fully unit-tested, no consumers | 1.5–2 days | done  |
| 2     | Renderer + export read the network; merged stroke boundaries; delete `junctionTrim`                               | 1 day      | done  |
| 3a    | `PlanDocument.joints` + backend model + v8 migration; the wall tool records tees; heal-on-open                    | ½ day      | done  |
| 3b    | Authoring: surface and corner snap targets, honest endpoints, corner and flush records                            | 1 day      | next  |
| 3c    | Constraint solver wired into the edit commands; select-tool drags maintain relations                              | ½–1 day    |       |
| 4     | Guides/anchors from the network, S1e ranking, requirements amendment                                              | ½–1 day    |       |

Each phase leaves the app working. Phase 2 is the first visible improvement;
phase 3 is where the reported screenshot becomes correct by construction.

### Phase 1 notes

Two things the build taught us, recorded because they change later phases:

- **Coincidence detection must test the body, not the spine.** An honestly
  stored T endpoint sits on the host's SURFACE, half a thickness from its spine,
  so `collectTees` matches against the host's band and accepts a legacy
  spine-placed endpoint as the same T. Landings within tolerance of a segment's
  ends are left for the corner and flush passes, which is what keeps an
  unequal-thickness continuation from being mis-read as a T.
- **Absence-of-guides tests were passing for the wrong reason.** Moving the
  anchor set onto the network meant a harness that supplied no network produced
  no anchors, so every "Alt suspends the guides" style assertion would have
  passed whether or not Alt did anything. They now all supply the network, which
  is what makes them assertions about behaviour rather than about a missing input.
- **Relation ids are derived from the parties, not random.** Three places create
  relations — the wall tool, a drag, the coincidence pass — and with random ids
  the same relation created twice would be two records. Deriving the id from the
  parties makes duplication impossible by construction and makes re-deriving an
  unchanged document a no-op.
- **Relations are adopted at gesture boundaries, not per mutation.** A drag emits
  a mutation per pointer move; deriving connectivity from each would record every
  wall the dragged one brushed past. `commitTransaction` is where the geometry
  means something. The same moment drops the relations the gesture's own edits
  broke (§10a), so an end dragged off its host and back keeps its tee.
- **Settle once, then verify beats counting passes.** The document proposed a
  two-pass cap for over-constrained loops. Satisfying each relation at most once
  already makes a cycle terminate; re-checking every relation afterwards is what
  reports the ones still violated, and doubles as a standalone document check
  (`violations`). No pass counter, and the report is about the geometry rather
  than about how hard the solver tried.
- **Surface orientation is not cosmetic.** `wallFaceOffsets` names left and
  right relative to a wall's DRAWING direction, so a helper that returned a
  wall's end segment pointing outward silently swapped the two surfaces. Caught
  by the flush solver tests; worth remembering for anything else that takes a
  segment from a wall end.
- **A flush continuation needs no direction guess after all.** The document
  worried that the shared side cannot be known at the first click. True, but the
  spine OFFSET is perpendicular to the shared surface, so it is fixed by the
  host's surface normal alone — and the offset is what places the point. Only the
  side LABEL in the record needs the direction, and that is settled by the
  second click. The placement is derived from the clicked chain rather than
  written back into it, so it re-solves live as the direction, thickness or
  reference side changes.
- **Category priority had to give way to nearest-wins among point targets.** On a
  12" wall the visible corner and the spine end sit 6" apart, so a fixed order
  (end, then surface corner) made whichever lost unreachable — the original
  defect wearing a new hat. Point targets still beat line targets outright per
  S3a; among the points the nearest wins.
- **The spine midpoint is still an invisible point target.** It outranks a
  surface hit within the capture radius, half a thickness inside a thick wall's
  body. Moving the midpoint affordance onto the two surfaces is the same
  argument as the rest of this document and is not yet done.
- **Connectivity can be derived until it is stored.** Phase 2 needed no schema
  change: the canvas and export call `deriveJoints(walls)` and resolve against
  that, so merged bodies work on today's documents. Phase 3 switches the source
  to stored joints and keeps `deriveJoints` as the repair path.
- **The tee clip is strictly better than `trimEndpointToHostFace`.** The old
  trim slides the spine along the wall's own direction, so its cap stays square
  to the butting wall and leaves a wedge at any non-perpendicular approach. The
  network clips both surfaces to the host's face LINE, so an angled T butts
  exactly (`networkGeometry.test.ts`, the 45° case).

## 9a. What opening a pre-v8 plan does

Deriving relations is not enough on its own. A v7 document stored a T endpoint on
the HOST's spine — half a thickness past where the wall really ends — so opening
one derives the relations AND solves once, which moves those endpoints onto the
surfaces they belong on. The stored geometry becomes honest at that moment, which
is the whole point: every parametric address on those walls (`Opening.t`,
`DeviceAttachment.t`) is measured along the spine, and a spine that was 6" too
long made all of them slightly wrong.

Consequence worth stating plainly: opening a legacy plan moves stored wall
endpoints by up to half a wall thickness, so an opening or device on an affected
wall shifts by that much relative to the wall's end. On the demo plan that is 4
endpoints of 9 walls. Acceptable here because the stored plans are development
fixtures; a plan with real content would want its openings and devices
recomputed in the same step.

## 10a. Breaking a relation

**Rule.** When a gesture (a drag, an Inspector edit, a CLI batch) closes, a joint
is dropped if it names a wall the gesture edited itself and its walls have come
apart. A wall the solver moved does not count as edited. The drop is in the
gesture's undo step, and undo puts each joint back in its place in the list,
since the solver reads them in order (`settleRelations` in `planEngine.ts`,
`standingParts` in `standingRelations.ts`).

"Come apart" is looser than `violations`: it accepts whatever the coincidence
pass would derive again.

| Joint    | Has come apart when                                                                                                    |
| -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `tee`    | the end is outside the host's thickness, measured across the recorded segment, by more than 1/8"                       |
| `tee`    | or the gesture took it farther past the end of that segment, by more than the host's thickness (it stays in line there) |
| `corner` | an end is more than 1/8" from the others; ends that still meet keep a smaller corner                                   |
| `flush`  | the surfaces are no longer parallel, or are more than 1/8" off one line                                                |

What follows from it:

- An end moved along its host stays attached. Moved to another host, or onto
  another segment of the same one, it lets go of the first and adoption attaches
  it to the second.
- A host shortened out of reach of an end lets go of it; lengthened again, it
  takes hold of it again, by adoption.
- A neighbour that could not follow, because one of its segments is locked or
  because a loop of relations is over-constrained, comes apart from the edited
  wall and is detached. The gap is visible, and unlocking the neighbour later must
  not make it jump.
- Thickness and reference side edits keep every relation the solver can restore.
- Splits, joins and deletions drop nothing by this rule: the first two do not move
  anything, and a deleted wall takes its joints with it.
- Deleting one wall of a corner of three or more leaves the others a smaller corner,
  same `rule`, in the same place in the list, unless they already have one. Only
  walls that still meet get it, so a corner already apart is not brought back. Tees
  and flush relations naming the deleted wall go, a wall standing on it included.
  This is the engine's rule (`releaseRelations`): it is recorded as `removeJoints`
  and `addJoints` before a `removeWall` with nothing left to drop, so undo, redo and
  a CLI inverse file replay it exactly, order included.
- A flush relation is about one surface line, so ends pulled apart ALONG it stay
  related: sideways moves still carry both walls.

**Joints already apart.** A plan saved before this rule may hold some, and a
gesture can leave one between two walls it only moved through the solver. Opening
the plan changes nothing. They pull nothing either: a gesture judges them against
the document as it found it, so editing the host leaves the detached end where it
is stored. The first edit of either wall drops the joint, unless the edit brought
the walls together again.

**Still not covered.**

- A corner or a flush relation cannot be broken by dragging, because the neighbour
  follows. The natural way is Alt during a drag — Alt already means "suspend the
  constraints" everywhere else in the editor — dropping the relations at the
  dragged ends instead of maintaining them. Not built.
- The resolver clips a tee's end to its host's surface line however far away the
  end is (`resolveTee`). So while an end is being dragged off, and for a joint
  already apart in a saved plan, the wall is drawn reaching the host until the
  joint is dropped.

## 11. Designed-for edge cases

Enumerated now so they are cases in the resolver rather than later patches:

- Acute-angle mitres past the 4× limit (bevel, as today).
- Anti-parallel ends at one point (doubling back) — no mitre point exists.
- Three or more walls at one joint.
- Closed loops: rings, no free ends, every vertex a join.
- Zero-length and duplicate-vertex segments (`dedupeConsecutive` stays the gate).
- An opening or device straddling a resolved end after a thickness change —
  clamped by `clampOpeningT` against the resolved span, not the raw spine.
- Walls whose reference is already `left`/`right`, where a flush relation is
  the natural default rather than an override.
- Over-constrained flush loops (§5 termination).
- Moving a host wall with several attached ends — one propagation, one undo entry.
- Hit-test tolerance at resolved ends, so clicking a mitre picks the wall the
  user sees.

## 12. Split and join

Spec S3's "split, joined" are two engine commands, `splitWall` and `joinWalls`,
planned by `engine/wallSplitJoin.ts`. Both obey one rule: **the drawing does not
change**. Wall bodies, outline strokes, openings, devices, wires and guides are
where they were, and so is every dimension end anchored to the walls; only how
the walls are recorded changes. A plan that would
break the rule is refused with a reason rather than approximated, and the editor
shows that reason before the click (the split pick's preview, the Inspector's
join button).

**Which joint holds two pieces together.** Two walls meeting end to end are a
`corner`, whatever the angle, including dead straight: the coincidence pass
claims coincident ends as a corner before the flush pass looks at them (§9), and
a split records exactly the joint that pass would derive, id included
(`cornerJointId`). Adoption at commit therefore finds nothing to add. A two-end
corner reproduces `offsetPolyline`'s join of the same vertex in one chain — the
mitre at an angle, two square caps meeting flush on a straight run — so the
pieces draw as the wall did. `flush` stays what it is for: unequal thicknesses.

**Split.** At an interior vertex, or `t` inches into a segment (a vertex is
inserted there; `t` at either end is that end's vertex).

- An open wall becomes two: the first keeps its id, the second takes the
  command's `newWallId`. Both keep thickness, reference side and colour; each
  keeps the locks of the segments it holds, and a locked segment cut in two
  leaves both halves locked.
- A **closed** wall becomes ONE open wall, same id, starting and ending at the
  split point. Its ends coincide, so `wallSpine` still folds it into a ring and
  it draws exactly as before; what changes is that a second split turns it into
  two walls with a corner at each meeting point. No joint relates a wall's own
  two ends (§9), so the select tool keeps them together itself: they share one
  vertex handle, which moves both, and segment drags and typed lengths edit it as
  the closed ring it draws as (spec S3, `unfoldRing`). Two walls from one click would
  need a second cut point the user never gave.
- Openings and devices move to the piece and segment that contain their drawn
  position, with `t` re-measured from the new segment start. A clamped one keeps
  its overshoot: the piece that draws it also has the end it is clamped at, so it
  is drawn in the same place and stays listed (REQUIREMENTS §4.2).
  Tees and flush body parties hosted on the wall move to the piece their butting
  end lands on; relations at the wall's far end follow it to the second piece;
  surface and point guides follow their segment or end. Ids are re-derived from
  the new parties (see the Phase 1 notes under §10).
- Dimension anchors (spec S8) follow the same way: a `vertex` anchor to the
  piece holding that vertex (the split vertex stays on the first piece), a
  `segment` anchor like an attachment, a `face_end` at the far end to the second
  piece, a `face_corner` to the piece holding its bend. At the split vertex itself
  it becomes the `face_end` of the first piece. A closed wall's anchors are renumbered from the cut.
- Refused: a cut through an opening (a pocket door's cavity counts) or a device
  footprint, which would re-clamp it; a vertex whose join bevels (past the 4×
  mitre limit) or doubles back, where two walls would leave visible cap lines
  across the wedge a chain draws clean; a point where another wall's free end
  lies, which the derived corner would swallow; a wall end.

**Join.** Two open walls whose ends share a two-end, mitred corner merge into the
first; the second is removed.

- The second is reversed first when it was drawn the other way. Everything
  measured along it flips with it: `t` from the other end, attachment sides and
  flush sides swap, a door's hinge and swing mirror, the reference side mirrors
  (so `left` drawn east joins `right` drawn west — the same physical side). A `t`
  past the end of its segment, drawn clamped there, comes out below 0 and is
  still clamped at the same end.
- The merged wall keeps the first wall's id and **colour**, even when the second
  had a different override; the Inspector says so before the join. Refusing
  would only make the user recolour one wall first.
- On a straight run the shared vertex goes and its two segments become one, so
  joining undoes a split (`engine/wallStraightening.ts`): the vertex lies within
  1e-6" of the line through its neighbours and the walls run on in the same
  direction. Positions are re-measured from the start of the longer segment;
  two locked segments leave a locked one. A loop closed by the join drops either
  or both of its meeting points this way. Other vertices are never touched, even
  on a straight run.
- The vertex **stays** where one segment could not stand in for two: one of them
  is locked and the other is not; a dimension end is anchored to the vertex; an
  attachment is held in place by the segment ending there and would be drawn
  elsewhere on a longer one (clamped, wider than its segment, a baseboard or a
  pocket door's cavity cut short); or an unattached wall end abuts right at the
  vertex, where adoption would now find a tee.
- Opening a closed wall renumbers it from the cut, so splitting it again and
  joining gives back the same ring, but possibly starting at another vertex.
- When the far ends meet too, the result is a closed wall.
- A point guide anchored at an end that disappears becomes a free guide on the
  same line, as deleting its wall would leave it. A dimension end anchored to a
  face corner where the two walls met stays on it, now a bend of the merged wall
  (`face_corner`), or on a straight run becomes a point along the merged segment;
  every other dimension anchor moves onto the merged wall,
  flipped with the second wall when it was reversed.
- Refused: different thickness or reference side; no shared corner; a third wall
  at that corner; a `square` corner (a single chain always mitres); another
  relation holding the ends that meet, or relating the two walls elsewhere
  (merging would relate a wall to itself); a closed or folded wall.
