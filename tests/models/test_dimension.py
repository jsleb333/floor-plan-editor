"""Tests for the Dimension model, focused on its end anchors (spec S8)."""

from typing import Any

import pytest
from backend.models.dimension import Dimension
from pydantic import ValidationError


def _dimension(**overrides: object) -> Dimension:
    """Build a free 10' dimension; ``overrides`` replace or add fields."""
    fields: dict[str, object] = {
        "id": "dm-1",
        "p1": {"x": 0.0, "y": 0.0},
        "p2": {"x": 120.0, "y": 0.0},
        "offset_in": 12.0,
    }
    fields.update(overrides)
    return Dimension.model_validate(fields)


class TestDimension:
    def test_anchors__when_absent__default_to_free_ends(self) -> None:
        """The fields are additive: a payload written before anchors existed still validates, as a dimension between two free points."""
        dimension = _dimension()

        assert dimension.anchor1 is None
        assert dimension.anchor2 is None

    @pytest.mark.parametrize(
        "anchor",
        [
            {"kind": "vertex", "wall_id": "wall-1", "vertex_index": 2},
            {"kind": "face_end", "wall_id": "wall-1", "end": "end", "side": "right"},
            {"kind": "segment", "wall_id": "wall-1", "segment_index": 1, "t": 30.0, "side": None},
            {"kind": "segment", "wall_id": "wall-1", "segment_index": 0, "t": 6.5, "side": "left"},
            {
                "kind": "face_corner",
                "wall_id": "wall-1",
                "vertex_index": 1,
                "side": "right",
                "bevel_end": "departing",
            },
        ],
    )
    def test_anchors__when_set_and_dumped__roundtrip_through_validation(
        self, anchor: dict[str, Any]
    ) -> None:
        """Every anchor kind survives a save/load cycle unchanged, on either end."""
        dimension = _dimension(anchor1=anchor, anchor2=anchor)

        dumped = dimension.model_dump(mode="json")

        assert dumped["anchor1"] == anchor
        assert Dimension.model_validate(dumped) == dimension

    def test_anchors__when_a_face_corner_names_no_bevel_end__take_the_arriving_one(self) -> None:
        """The bevel end only matters past the mitre limit, so leaving it out still names one corner."""
        corner = {"kind": "face_corner", "wall_id": "w", "vertex_index": 1, "side": "left"}

        dumped = _dimension(anchor1=corner).model_dump(mode="json")

        assert dumped["anchor1"] == {**corner, "bevel_end": "arriving"}

    def test_anchors__when_kind_is_unknown__are_rejected(self) -> None:
        """An anchor says which geometry to follow; one the editor cannot resolve is not a dimension end."""
        with pytest.raises(ValidationError):
            _dimension(anchor1={"kind": "centroid", "wall_id": "wall-1"})

    def test_anchors__when_vertex_index_is_negative__are_rejected(self) -> None:
        """Vertex indices address a wall's reference polyline from its first vertex."""
        with pytest.raises(ValidationError):
            _dimension(anchor2={"kind": "vertex", "wall_id": "wall-1", "vertex_index": -1})
        with pytest.raises(ValidationError):
            _dimension(
                anchor2={
                    "kind": "face_corner",
                    "wall_id": "wall-1",
                    "vertex_index": -1,
                    "side": "left",
                }
            )
