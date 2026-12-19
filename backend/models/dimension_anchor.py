"""Dimension anchor union type."""

from typing import Annotated

from pydantic import Field

from backend.models.dimension_face_end_anchor import DimensionFaceEndAnchor
from backend.models.dimension_segment_anchor import DimensionSegmentAnchor
from backend.models.dimension_vertex_anchor import DimensionVertexAnchor


type DimensionAnchor = Annotated[
    DimensionVertexAnchor | DimensionFaceEndAnchor | DimensionSegmentAnchor,
    Field(discriminator="kind"),
]
"""The wall geometry a dimension end follows, discriminated by ``kind``.

A dimension end without an anchor is a free point. See spec S8 and
``docs/ARCHITECTURE.md`` ("Dimension anchors").
"""
