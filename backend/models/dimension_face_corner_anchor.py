"""Dimension face-corner anchor domain model."""

from typing import Literal

from pydantic import BaseModel, Field


class DimensionFaceCornerAnchor(BaseModel):
    """A dimension end held on the corner one face of a wall makes at a bend.

    Role:
        The anchor a dimension end records when it was snapped to a visible
        corner at an interior vertex of a wall, or at any vertex of a closed
        one (spec S8). It names the vertex and the face, never a position, so
        the end stays on the corner when the wall moves, bends or changes
        thickness. Past the mitre limit the outer face is bevelled into two
        corners: ``bevel_end`` says which, the one ending the segment that
        arrives at the vertex or the one starting the segment that departs
        from it, along the drawing direction. It has no effect at a mitre.
    """

    kind: Literal["face_corner"] = "face_corner"
    wall_id: str
    vertex_index: int = Field(ge=0)
    side: Literal["left", "right"]
    bevel_end: Literal["arriving", "departing"] = "arriving"
