"""Dimension segment anchor domain model."""

from typing import Literal

from pydantic import BaseModel, Field


class DimensionSegmentAnchor(BaseModel):
    """A dimension end held at a point along one segment of a wall.

    Role:
        The anchor a dimension end records when it was snapped to a point
        along a wall (spec S8): a segment midpoint, a projection onto the
        reference line, or a point on one face. It is the parametric address
        of spec section 4.2 — ``t`` inches from the segment start along the
        reference line, clamped to the segment — with ``side`` naming the
        face the point sits on, or ``None`` for the reference line itself.
    """

    kind: Literal["segment"] = "segment"
    wall_id: str
    segment_index: int = Field(ge=0)
    t: float
    side: Literal["left", "right"] | None = None
