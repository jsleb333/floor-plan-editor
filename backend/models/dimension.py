"""Dimension annotation domain model."""

from pydantic import BaseModel

from backend.models.dimension_anchor import DimensionAnchor
from backend.models.point import Point


class Dimension(BaseModel):
    """A persistent dimension line between two points (spec S8).

    Role:
        Annotation that displays the real distance between its two ends,
        drawn offset from the measured line by ``offset_in`` inches. Each end
        is either free — the point ``p1``/``p2`` — or anchored to the wall
        geometry it was snapped to (``anchor1``/``anchor2``), in which case
        its position is resolved from that wall on every render and
        ``p1``/``p2`` only keep where the end was when the dimension was last
        written, the fallback if the anchor ever stops resolving. The
        displayed value is always derived live.
    """

    id: str
    p1: Point
    p2: Point
    offset_in: float = 12
    anchor1: DimensionAnchor | None = None
    anchor2: DimensionAnchor | None = None
