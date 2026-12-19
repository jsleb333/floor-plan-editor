"""Dimension face-end anchor domain model."""

from typing import Literal

from pydantic import BaseModel


class DimensionFaceEndAnchor(BaseModel):
    """A dimension end held on the corner one face of a wall makes at one of its ends.

    Role:
        The anchor a dimension end records when it was snapped to a visible
        wall corner (spec S8). The corner is resolved through the wall
        network, so it is the mitre, butt or tee corner the wall draws right
        now, and follows it when the wall or the walls it joins move.
    """

    kind: Literal["face_end"] = "face_end"
    wall_id: str
    end: Literal["start", "end"]
    side: Literal["left", "right"]
