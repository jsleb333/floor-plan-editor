# Gap roadmap

The work left between the code and `docs/REQUIREMENTS.md`, from the audit of
2026-12-19. Each **build** item is done by one agent in its own worktree,
branched from local `main`, then checked and fast-forwarded into `main`.
Items run one at a time, in table order. **Decisions** are yours to make
before anyone builds them.

Status: `todo` · `in progress` · `done` · `partial` · `blocked`

## Build

| ID | Gap | Spec | Size | Status | Result |
|---|---|---|---|---|---|
| G1 | Wire curves follow their devices: interior control points move proportionally when an endpoint device (or its wall) moves | W3 | M | todo | |
| G2 | Deleting a device offers to reconnect or delete its wires, not a silent cascade | W5 | M | todo | |
| G3 | Split and join walls, reassigning openings and devices to the right piece | S3, §4.2 | L | todo | |
| G4 | Dimension annotations attach to geometry and update when it moves | S8 | L | todo | |
| G5 | Temporary dimensions while drawing walls and dragging wall vertices; click a chip to cycle its anchor | S2a | L | todo | |
| G6 | Layer locks for structure, devices and annotations; hidden or locked layers can't be selected | E7 | M | todo | |
| G7 | App-wide preferences: display precision, grid size, panel collapsed states; the creation card seeds from them | §5.9 tier 1, P5 | M | todo | |
| G8 | Per-plan device catalog defaults: edit default load per type, with "apply to existing" | §5.9 tier 2 | M | todo | |
| G9 | Duplicate by dragging with a modifier held | D3 | S | todo | |
| G10 | Control-link arcs show on hover, not only on selection | D6 | S | todo | |
| G11 | Exact-length typing on the canvas for a selected segment; a context menu with the segment padlock | S3b | M | todo | |
| G12 | Attachments clamped by a shrunk segment are flagged in a validation list | §4.2 | M | todo | |
| G13 | Mitred interior corners of a chain are snap targets | S3a | S | todo | |
| G14 | Inspector progressive disclosure: rarely used fields behind a "More" expander | §6.2 | S | todo | |
| G15 | Export can leave out structure and devices | X4 | S | todo | |
| G16 | Inspector editing for dimension endpoints | §5.9 tier 3 | S | todo | |
| G17 | Free PNG export scale and custom label size | X3, S7 | S | todo | |

## Decisions

Each of these is a place where the code and the spec disagree on purpose, or
where the fix changes behaviour you rely on. Answer them and they become build
items or spec edits.

| ID | Question | Today |
|---|---|---|
| D1 | Drop the Python backend and keep only the browser (IndexedDB) build? | Both are maintained, with every rule written twice |
| D2 | Should Esc finish a wall chain (spec S1) or cancel it (code)? | Cancels, with a test pinning it |
| D3 | Is the tape measure Inspector-only (spec E10) or also in Structure (code)? | Both modes |
| D4 | Floating top and status bars (spec §6.1) or docked strips (code)? | Docked |
| D5 | Snap capture radius in real inches (spec §3) or screen pixels (code)? | 10 px |
| D6 | Load warning above 80 % (spec C4) or at 80 % and above (code)? | At 80 % and above, in both languages |
| D7 | Enforce one circuit per device in the wire tool (C3), or only warn? | Warns in the circuits panel since 2026-12-19 |
| D8 | Should Delete and arrow nudge work in every tool (E4), not only Select? | Select only |
| D9 | Delete the loop-close fallback notice from S1c? The nudge step closes every loop first, so it can't happen | Not implemented |
| D10 | Refresh §8 data model and §9 API in the spec (v1 → v10, renamed fields) | Waits on D1 |

## Log

Newest first. One line per finished item: what landed, and anything left over.
