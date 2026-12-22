# Gap roadmap

The work left between the code and `docs/REQUIREMENTS.md`, from the audit of
2026-12-19. Each **build** item is done by one agent in its own worktree,
branched from local `main`, then checked and fast-forwarded into `main`.
Items run one at a time, in table order. Resumed 2026-12-21. **Decisions** are yours to make
before anyone builds them.

Status: `todo` · `in progress` · `done` · `partial` · `blocked`

## Build

| ID | Gap | Spec | Size | Status | Result |
|---|---|---|---|---|---|
| G1 | Wire curves follow their devices: interior control points move proportionally when an endpoint device (or its wall) moves | W3 | M | done | Control points follow by a similarity transform, in the plan engine, same undo step |
| G2 | Deleting a device offers to reconnect or delete its wires, not a silent cascade | W5 | M | done | A non-modal bar offers Reconnect, Delete or Cancel; one undo step |
| G3 | Split and join walls, reassigning openings and devices to the right piece | S3, §4.2 | L | done | Inspector actions plus K (split) and J (join); refused with a reason when the drawing would change |
| G4 | Dimension annotations attach to geometry and update when it moves | S8 | L | done | Ends anchor to a wall vertex, face corner or segment point (schema v11); free otherwise |
| G5 | Temporary dimensions while drawing walls and dragging wall vertices; click a chip to cycle its anchor | S2a | L | partial | Wall tool's first vertex and vertex drags; A or a chip click cycles the anchor. See log |
| G6 | Layer locks for structure, devices and annotations; hidden or locked layers can't be selected | E7 | M | done | Lock buttons beside the eyes in the overview, guides included; locks last for the session |
| G7 | App-wide preferences: display precision, grid size, panel collapsed states; the creation card seeds from them | §5.9 tier 1, P5 | M | done | App preferences section in the Inspector overview; a new plan follows the precision preference unless one is picked |
| G8 | Per-plan device catalog defaults: edit default load per type, with "apply to existing" | §5.9 tier 2 | M | done | "Default device loads" in the Inspector overview; placed devices keep their load until the default is applied to them |
| G9 | Duplicate by dragging with a modifier held | D3 | S | done | Ctrl (Cmd on macOS) + drag moves a copy; the original keeps its wires and links |
| G10 | Control-link arcs show on hover, not only on selection | D6 | S | done | With the Select and Device tools, over devices that are drawn |
| G11 | Exact-length typing on the canvas for a selected segment; a context menu with the segment padlock | S3b | M | done | Clicking a wall makes that segment active; type a length and press Enter. Right-click has lock/unlock segment, lock all, unlock all |
| G12 | Attachments clamped by a shrunk segment are flagged in a validation list | §4.2 | M | done | Status bar count opens a list in the Structure overview; "Keep here" stores the drawn position. `plan validate` reports the same |
| G13 | Mitred interior corners of a chain are snap targets | S3a | S | done | Both face corners at every bend, and at every vertex of a closed wall; the new wall is joined to the surface it faces |
| G14 | Inspector progressive disclosure: rarely used fields behind a "More" expander | §6.2 | S | done | A device's load override and notes; the collapsed line names what is set |
| G15 | Export can leave out structure and devices | X4 | S | done | Two checkboxes in the export dialog; `--no-structure` and `--no-devices` on `plan render` |
| G16 | Inspector editing for dimension endpoints | §5.9 tier 3 | S | done | X and Y of a free end; Release and distance along the segment for an anchored one |
| G17 | Free PNG export scale and custom label size | X3, S7 | S | done | Any scale from 1 to 600 pixels per foot, with the image size shown; any label size from 1 to 120 inches |
| G18 | Esc finishes a wall chain instead of cancelling it | S1, E4 (D2) | S | done | Esc commits the placed vertices like Enter; the first Esc still clears a typed length |
| G19 | The tape measure is available in every mode, Electrical included | E10 (D3) | S | done | M works in Electrical mode too |
| G20 | The wire tool refuses to put a device on a second circuit (data and low-voltage pseudo-circuits keep their exception) | C3 (D7) | M | done | Engine refuses a second circuit of any kind (sources exempt); wire tool shows why before the click |
| G21 | Delete removes the selection whatever tool is armed | E4 (D8) | S | done | Falls through after the armed tool's own key handling |
| G22 | Joining walls drops the shared vertex when the two segments are collinear, so split then join round-trips | S3 | S | done | The vertex stays where something depends on it: one segment locked, a dimension on it, a clamped element |
| G23 | A closed wall opened by a split has its first and last vertices on one point; their drag handles overlap | S3 | S | done | One handle for both ends, moving them together. See D12 |
| G24 | Deleting a wall that carries wired devices offers the same reconnect-or-delete choice as deleting a device | W5 | S | done | Same bar, counting the walls, devices and wires; `removeWall` takes the same options in the CLI |
| G25 | ARCHITECTURE.md still names `junctions` and `junctionTrim.ts` in the stored-vs-derived table and module map | docs | S | done | The wall pipeline and caching paragraphs too |
| G26 | Labels can be rotated: a `rotation_deg` field (schema change, after G4), drawn on canvas and in export, editable in the Inspector and the CLI. Requested 2026-12-19 | S7 | M | done | Schema v12; rotates about the label's anchor on canvas and in export; Inspector field with 0°/90° buttons |
| G27 | Status bar says "Typed offset" when typing drives an offset, not "Typed length" | S2a | S | done | Names a length, offset, width or angle; read by screen readers only |
| G28 | Vertex-drag chips rarely show with angle snap on (the vertex leaves the host at once); segment-drag chips can't cycle their anchor | S2a | M | done | The vertex stays on its host while the cursor is near it; A cycles segment-drag chips |
| G29 | Host-offset chips at a corner turning away from the measured side can be off by half the host's thickness | S2a | S | done | Read on the host's face, to the outside corner; devices sliding along a wall too |
| G30 | Devices hidden through their circuit's device toggle can still be clicked and band-selected, and keep their control-link arcs when selected. `isDeviceHiddenByCircuits` already holds the rule | C6, E7 | S | done | No tool can pick a device that isn't drawn, and hiding one drops it from the selection |
| G31 | Splitting a wall, reversing one in a join, or changing a clamped opening's width stores the clamped position silently, so the original is lost without a list entry | §4.2 | S | done | The stored position is kept and stays listed in every case |
| G32 | A wall started or ended on the mitred corner between two separate walls is usually left unattached; it records a relation only when square to the mitre line | S3a | S | done | Joined to the wall it faces most squarely, as at a bend |
| G33 | Outer bend corners can't anchor dimensions, and inner ones anchor by distance along the segment, so a thickness change shifts them off the corner. Needs a new anchor kind (schema change) | S8 | M | todo | |
| G34 | The export legend lists a selected circuit that has no wires on the sheet | X5 | S | done | A circuit is listed only when one of its wires is drawn |
| G35 | After a closed wall is opened, dragging its first or last segment, or typing its length, moves only one of the two coincident ends and tears the ring | S3 | S | done | Edited as the closed ring it draws as, locks and misclosure included |
| G36 | Dragging a joined wall end off its host keeps the old joint, so a later edit of the host pulls the end back | S3, S3a | M | done | A joint goes when an edit of one of its walls ends with the walls apart; undo restores it. See D13 |
| G37 | Moving several joined walls together can shift a partition slightly (0.6" in a test), depending on the order the walls are updated | S3 | M | todo | |
| G38 | Deleting one wall of a corner of three or more removes the whole joint, so the walls that stay may lose their link. Read in the code, not reproduced | S3 | S | todo | |

## Decisions

Places where the code and the spec disagreed, or where a fix changes
behaviour. Answered ones are either fixed in the spec or turned into build
items.

| ID | Question | Decision |
|---|---|---|
| D1 | Drop the Python backend and keep only the browser (IndexedDB) build? | Open |
| D2 | Should Esc finish a wall chain or cancel it? | Finish, as S1 says. Build item G18 |
| D3 | Which modes is the tape measure in? | All modes. Spec E10 updated; build item G19 |
| D4 | Floating top and status bars, or docked strips? | Docked, as built. Spec §6.1 updated |
| D5 | Snap capture radius in real inches or screen pixels? | Screen pixels, as built. Spec §3 updated |
| D6 | Load warning above 80 %, or at 80 % and above? | At 80 % and above, as built. Spec C4 updated |
| D7 | Enforce one circuit per device in the wire tool, or only warn? | Enforce: zero or one circuit. Build item G20 |
| D8 | Should Delete and arrow nudge work in every tool, not only Select? | Delete in every tool, arrows stay in Select. Spec E4 updated; build item G21 |
| D9 | Delete the loop-close fallback notice from S1c? The nudge step closes every loop first, so it can't happen | Deleted from spec S1c |
| D10 | Refresh §8 data model and §9 API in the spec (v1 → v10, renamed fields) | Waits on D1 |
| D11 | Should the creation card also offer default device loads? §5.9 says all plan settings are seeded there, P5 lists only thickness presets and precision | Open |
| D12 | After splitting a closed wall, should its two ends be separable by dragging? Since G23 they share one handle, so making a gap takes a second split and deleting a piece | Open |
| D13 | Draw a detached wall end where it really is? A T is drawn reaching its host however far its end is, so an end being dragged off looks attached until release, and one already detached in an old plan looks attached until its wall is edited | Open. Changing it would alter how such plans look on opening and in exports |

## Log

Newest first. One line per finished item: what landed, and anything left over.

- 2026-12-22 · **G32, G35 and G36 done.** Dragging a joined wall end off its host now detaches it, so later edits no longer pull it back; an end dragged off and back in one go stays attached, and a neighbour that can't follow because it is locked is detached. Two solver bugs fixed on the way: only one neighbour followed at a corner of three or more walls, and moving a wall joined to an opened ring tore the ring. An opened ring now survives segment drags and typed lengths. Walls ending on the corner between two walls are attached. Left over: untested in a browser; a corner can't be pulled apart by dragging, since the neighbour follows; follow-ups logged as G37, G38 and D13.
- 2026-12-22 · **G30, G31 and G34 done.** Devices hidden through their circuit, or with the whole layer, can't be picked by any tool, wires and control links included. Splitting, joining and resizing an opening keep a clamped element's stored position, and a door widened past what fits is now listed. The export legend lists only circuits with a wire on the sheet, so a device can carry a colour the legend doesn't explain. Left over: untested in a browser; after a join that reverses a wall, lengthening it may not bring a clamped element back.
- 2026-12-22 · **G28 and G29 done.** A vertex dragged along the wall it stands on stays there with its chips, moving between positions that keep 0/45/90° angles; a typed value places it anywhere. A cycles the anchor of segment-drag chips. Chips near a corner turning away were off by half the host's thickness or all of it, depending on the reference side, for walls and devices alike; they now read to the outside corner. Left over: untested in a browser; a host ending on another wall at a slant may still read slightly off; stale joints logged as G36.
- 2026-12-22 · **G24 done.** Deleting a wall with wired devices asks to reconnect or delete their wires. Reconnect bridges across everything being deleted, one circuit at a time, as one undo step; CLI batches still delete wires unless told otherwise. Left over: untested in a browser; with Devices locked, deleting a wall still changes its devices and wires.
- 2026-12-22 · **G25 and G27 done.** ARCHITECTURE.md describes the wall network everywhere it still described junctions. The typed-value echo in the status bar has a label for assistive tech that matches what is typed; it doesn't change on screen.
- 2026-12-22 · **G22 and G23 done.** Joining walls on a straight run drops the vertex they met at, so split then join gives the original wall back. A wall ending where it starts, as splitting a closed wall leaves it, has one handle on that corner; before, dragging it moved one end and tore the ring open. Left over: untested in a browser; a closed wall opened by one split can't be closed again by a join, only by undo; segment edits logged as G35.
- 2026-12-22 · **G19 done.** The tape measure is on the Electrical tool rail, on M like in the other modes. Untested in a browser.
- 2026-12-22 · **G17 done.** The PNG export takes a typed scale, shows the image size, and refuses an image over 16 megapixels before the click, giving the largest scale that fits. The label Inspector takes a typed size next to the presets. Left over: untested in a browser, a real PNG at a custom scale included; a very long, thin sheet could still pass a browser's limit on one side.
- 2026-12-22 · **G16 done.** A free dimension end takes a typed X or Y; an end anchored to a wall can be released, and one anchored along a segment takes a distance from its start. Values off the segment or giving a zero length are refused. Left over: untested in a browser; nothing on the canvas shows which end is P1 or P2, or where a segment starts.
- 2026-12-22 · **G15 done.** SVG and PNG exports can leave out structure (walls, openings, stairs) or devices, and the legend follows. The plan keeps its place and scale, so SVG sheets of different layers overlay; default exports are unchanged. Left over: dialog untested in a browser; CLI PNGs are fitted to `--width`, so they overlay reliably only with `--no-legend`; legend gap logged as G34.
- 2026-12-22 · **G14 done.** A device's load override and notes sit behind "More", which names what is set while collapsed ("Load 1000 W · notes") and stays as last left. The other inspectors had no clearly rare field and are unchanged. Left over: untested in a browser; a baseboard wattage that isn't a preset is now typed behind "More"; a device following the default no longer shows that load until "More" is opened.
- 2026-12-22 · **G13 done.** Walls, dimensions and the tape land exactly on the corners where a wall bends. A wall ending there is joined to whichever surface it faces most squarely, and follows that surface, not the corner. A wall end already joined near a bend no longer gains a second joint on the other segment, which could tilt it. Left over: untested in a browser; at an outer corner, thinning the host can leave a gap; vertex drags still don't snap to corners; follow-ups logged as G32 and G33.
- 2026-12-22 · **G12 done.** Doors, windows, wall devices and dimension ends that no longer fit where they were placed are counted in the status bar and listed, worked out from the plan with nothing stored. Clicking an entry selects it and pans to it. Lengthening the wall or moving the element clears it. Left over: untested in a browser; walls are named by thickness and segment, so similar walls read alike; a baseboard that only overhangs the end isn't listed; silent clamps logged as G31.
- 2026-12-22 · **G11 done.** With the Select tool, a length typed after clicking a wall segment sets it exactly; refusals and blocking locks show the same way as from the Inspector. Right-clicking a wall opens the lock menu. A held Backspace no longer deletes the selection. Left over: untested in a browser (highlight, text placement, menu near window edges); lengths typed on walls joined to other walls have no test; the menu can't be opened from the keyboard.
- 2026-12-21 · **G10 done.** Hovering a linked switch or target shows its control-link arcs, with the Select and Device tools and not during a drag. Left over: untested in a browser; frame rate not measured; where a label or opening lies over a device, hovering shows the device's arcs though a click picks the other element.
- 2026-12-21 · **G9 done.** Ctrl/Cmd-dragging a device drags a copy, as one undo step; Esc, or dropping it back on the original, leaves nothing. In a group only free and ceiling devices are copied, since a plain group drag doesn't move wall-mounted ones either. Paste, duplicate and arrow nudges are now ignored during a drag. Left over: untested in a browser, Cmd on macOS included.
- 2026-12-21 · **G8 done.** A plan's default load per device type can be changed or reset. Placed devices that followed the old default keep it as their own load, so circuit totals don't move; "Apply to existing" is offered per load now in use, with counts. Each action is one undo step, shared with the CLI. Left over: untested in a browser; a load kept this way can't be told apart from one typed by hand; a locked Devices layer doesn't disable the apply buttons; the creation card is unchanged (D11).
- 2026-12-21 · **G7 done.** Display precision and grid size (1 to 12 inches, drawn and snapped alike) are browser-wide preferences, and the "Defaults" and "Archived plans" sections remember whether they are open. Plans without their own precision follow the preference, exports included; existing documents are unchanged. Left over: untested in a browser; editable only with a plan open; the plan CLI can't see the preference and renders those plans at 1/8"; other open tabs pick up a change on reload.
- 2026-12-21 · **G6 done.** Structure, devices (wires included), annotations and guides can be locked. Hidden or locked elements can't be clicked, band-selected, nudged, dragged or deleted, and leave the selection; a lock also disables the layer's placement tools. Left over: untested in a browser; a lock doesn't stop indirect changes (deleting a wall removes its devices, circuit edits, undo); per-circuit hidden devices logged as G30.
- 2026-12-21 · **G5 partial.** Along-host temporary dimensions: the wall tool's first vertex on a host wall can be placed by a typed offset (once the chain has started, typing stays the segment length), vertex drags on a host get the same chips, and A or a chip click cycles near face / reference line / far face. Device chips now measure the same way. Gaps logged as G27 to G29. Untested in a browser.
- 2026-12-21 · **G20 done.** `addWire` and endpoint/circuit-changing `updateWire` are refused when a non-source device would be on two circuits, in the editor and the CLI. Plans already breaking the rule still open. Untested in a browser.
- 2026-12-21 · **G18 done.** Esc finishes a wall chain (a lone vertex is discarded); the shortcut overlay says so. Untested in a browser.
- 2026-12-19 · **G26 done.** Labels have `rotation_deg` (schema v12), drawn rotated on canvas and in SVG/PNG export, hit-tested against the rotated box, editable in the Inspector and the CLI. Left over: untested in a browser; band selection uses the rotated label's axis-aligned box.
- 2026-12-19 · **G4 done.** Schema v11: each dimension end can anchor to a wall vertex, face corner or point on a segment, resolved live on canvas, in export and in the CLI. Split, join and wall deletion keep or free anchors. Dragging an end re-anchors or frees it. Left over: untested in a browser; a midpoint anchor keeps its distance, not the midpoint; no pre-click anchor indicator.
- 2026-12-19 · **G3 done.** `splitWall` and `joinWalls` engine commands (also in the plan CLI); split from the Inspector or K with a canvas pick, join two selected walls with J. Attachments, joints and guides are remapped and the drawing is tested identical before and after. Follow-ups logged as G22, G23 and G25.
- 2026-12-19 · **G21 done.** Delete and Backspace remove the selection under any armed tool, once the tool has no typed input to edit; arrow nudge stays Select-only. Left over: no test that Backspace still edits a tool's typed buffer first.
- 2026-12-19 · **G2 done.** Deleting a wired device (Delete key or any Inspector delete) asks, in a bar under the canvas, whether to reconnect or delete its wires. Reconnect bridges each circuit's other ends to the source-side neighbour. Left over: deleting a *wall* still removes its devices' wires without asking; reconnecting assumes a wire's `from` end is the source side.
- 2026-12-19 · **G1 done.** The plan engine reshapes a wire's control points whenever `updateDevice` or `updateWall` moves an endpoint; 1,206 frontend tests pass. Left over: the step where an endpoint can't be resolved (a host segment squeezed to zero) is untested.
