"""Plan document domain model."""

from pydantic import BaseModel, Field

from backend.constants import CURRENT_SCHEMA_VERSION, DEFAULT_THICKNESS_PRESETS_IN
from backend.models.circuit import Circuit
from backend.models.control_link import ControlLink
from backend.models.device import Device
from backend.models.dimension import Dimension
from backend.models.guide import Guide
from backend.models.joint import Joint
from backend.models.label import Label
from backend.models.opening import Opening
from backend.models.point import Point
from backend.models.stairs import Stairs
from backend.models.underlay import Underlay
from backend.models.viewport import Viewport
from backend.models.wall import Wall
from backend.models.wire import Wire


class PlanDocument(BaseModel):
    """The versioned JSON document holding everything a plan contains.

    Role:
        Unit of persistence and autosave. Schema version 13 carries the
        viewport, the optional tracing underlay, the structure element
        collections (walls with their optional colour override — spec S1f —,
        openings, stairs, labels, dimensions), the
        electrical devices with their plan-level default loads
        (``catalog_defaults``, keyed by device type value, spec section 5.9
        tier 2; empty means pure catalog defaults), the plan-level wall
        thickness presets (spec section 5.9 tier 2, ordered [exterior,
        interior alternative, interior default]), the per-plan display
        precision override ``display_precision_in`` (spec section 5.9 tier
        2; None falls back to the tier-1 app preference), the per-plan
        ``preset_lists`` (spec section 5.9 tier 2; user-grown option buttons
        for tools such as door/window/stairs width, keyed by a canonical name
        from ``backend.constants`` — e.g. ``door_width`` — a key absent from
        the dict means "use that list's built-in defaults", so new preset
        lists never require a schema change), the electrical
        layout — the colour-coded ``circuits``, the ``wires`` connecting
        devices into them (spec section 5.6) and the documentary switch
        ``control_links`` (spec D6) — the ``active_tool`` last armed in the
        editor (spec P4/E9; the frontend owns the valid tool ids and falls
        back to Select on unknown values) and the ``active_mode`` last active
        workspace mode (spec P4/E10; the frontend owns the valid mode ids —
        ``structure`` | ``electrical`` | ``inspector`` — and resolves the mode
        from the tool when the two disagree), so a session restores where it
        left off. Version 10 moves wall connectivity into the document-level
        ``joints`` (spec S1b/S3a, ``docs/WALL_NETWORK.md``) and adds the S9
        custom ``guides`` — anchored guides store a relation to a wall
        surface or end, never a bare coordinate. Version 11 lets each
        dimension end anchor to the wall geometry it was snapped to (spec S8),
        so the dimension follows the walls it measures. Version 12 gives each
        label a rotation about its anchor (spec S7). Version 13 lets a
        dimension end anchor to a face corner at a wall's bend. Older documents are
        migrated forward on read by
        :class:`backend.core.plan_migrator.PlanMigrator`; incoming documents
        with an older shape still validate because every field added since
        v1 has a default.
    """

    schema_version: int = CURRENT_SCHEMA_VERSION
    viewport: Viewport = Field(
        default_factory=lambda: Viewport(center=Point(x=0.0, y=0.0), zoom=1.0)
    )
    underlay: Underlay | None = None
    walls: list[Wall] = Field(default_factory=list)
    joints: list[Joint] = Field(default_factory=list)
    guides: list[Guide] = Field(default_factory=list)
    openings: list[Opening] = Field(default_factory=list)
    stairs: list[Stairs] = Field(default_factory=list)
    labels: list[Label] = Field(default_factory=list)
    dimensions: list[Dimension] = Field(default_factory=list)
    devices: list[Device] = Field(default_factory=list)
    catalog_defaults: dict[str, float] = Field(default_factory=dict)
    thickness_presets_in: list[float] = Field(
        default_factory=lambda: list(DEFAULT_THICKNESS_PRESETS_IN)
    )
    display_precision_in: float | None = None
    preset_lists: dict[str, list[float]] = Field(default_factory=dict)
    circuits: list[Circuit] = Field(default_factory=list)
    wires: list[Wire] = Field(default_factory=list)
    control_links: list[ControlLink] = Field(default_factory=list)
    active_tool: str | None = None
    active_mode: str | None = None
