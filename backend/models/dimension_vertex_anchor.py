"""Dimension vertex anchor domain model."""

from typing import Literal

from pydantic import BaseModel, Field


class DimensionVertexAnchor(BaseModel):
    """A dimension end held on one vertex of a wall's reference polyline.

    Role:
        The anchor a dimension end records when it was snapped to a wall
        vertex (spec S8). It names the vertex instead of caching its
        coordinates, so the measured point follows the vertex through every
        move, drag, exact-length edit and constraint solve.
    """

    kind: Literal["vertex"] = "vertex"
    wall_id: str
    vertex_index: int = Field(ge=0)
