"""The V-5 operation catalogue: every allowlisted operation validates, names its targets and
is described to the model."""

from typing import Any

import pytest
from pydantic import ValidationError

from app.agent.prompt import SYSTEM_PROMPT, user_message
from app.agent.schemas import (
    ALLOWED_OPERATIONS,
    AgentRequest,
    ReadyResponse,
    agent_response_adapter,
    target_ids,
)

IDS = ["a", "b", "c"]

# One valid example per operation, and the targets it names.
VALID: dict[str, tuple[dict[str, Any], list[str]]] = {
    "shape.create": ({"shape": "rectangle"}, []),
    "text.create": ({"text": "Hi"}, []),
    "document.set_background": ({"color": "#000"}, []),
    "object.change_fill": ({"objectIds": IDS, "fill": "#000"}, IDS),
    "object.change_stroke": ({"objectIds": IDS, "stroke": None}, IDS),
    "object.change_opacity": ({"objectIds": IDS, "opacity": 0.5}, IDS),
    "object.change_corner_radius": ({"objectIds": IDS, "cornerRadius": 12}, IDS),
    "shape.update": ({"objectIds": IDS, "points": 7}, IDS),
    "object.move": ({"objectIds": IDS, "dx": 10, "dy": -5}, IDS),
    "object.rotate": ({"objectId": "a", "rotation": 90}, ["a"]),
    "selection.rotate": ({"objectIds": IDS, "angle": -45}, IDS),
    "object.resize": ({"objectId": "a", "width": 500}, ["a"]),
    "selection.scale": ({"objectIds": IDS, "sx": 2}, IDS),
    "object.flip": ({"objectIds": ["a"], "axis": "horizontal"}, ["a"]),
    "selection.flip": ({"objectIds": IDS, "axis": "vertical"}, IDS),
    "text.update": ({"objectId": "a", "text": "Big Sale"}, ["a"]),
    "text.change_format": ({"objectIds": IDS, "fontFamily": "Lora Variable", "fontSize": 48}, IDS),
    "object.delete": ({"objectIds": IDS}, IDS),
    "object.rename": ({"objectId": "a", "name": "Logo"}, ["a"]),
    "layer.bring_to_front": ({"objectIds": IDS}, IDS),
    "layer.send_to_back": ({"objectIds": IDS}, IDS),
    "layer.move_forward": ({"objectIds": IDS}, IDS),
    "layer.move_backward": ({"objectIds": IDS}, IDS),
    "layout.align": ({"objectIds": IDS, "align": "middle"}, IDS),
    "layout.distribute": ({"objectIds": IDS, "axis": "horizontal"}, IDS),
    "layout.position": (
        {"objectIds": ["a"], "relativeTo": {"objectId": "b", "side": "below", "gap": 30}},
        ["a", "b"],
    ),
    "group.create": ({"objectIds": ["a", "b"]}, ["a", "b"]),
    "group.ungroup": ({"objectIds": ["a"]}, ["a"]),
    "document.resize": ({"width": 1080, "height": 1920, "scaleContent": True}, []),
    "document.rename": ({"name": "Summer Sale"}, []),
    "history.undo": ({}, []),
    "history.redo": ({}, []),
}


def ready(operation: str, parameters: dict[str, Any]) -> dict[str, Any]:
    return {"status": "ready", "operations": [{"operation": operation, "parameters": parameters}]}


def test_every_allowed_operation_has_an_example() -> None:
    assert sorted(VALID) == sorted(ALLOWED_OPERATIONS)


@pytest.mark.parametrize("operation", sorted(VALID))
def test_valid_operation_and_its_targets(operation: str) -> None:
    parameters, targets = VALID[operation]
    result = agent_response_adapter.validate_python(ready(operation, parameters))
    assert isinstance(result, ReadyResponse)
    assert target_ids(result.operations[0]) == targets
    assert result.to_wire()["operations"][0] == {"operation": operation, "parameters": parameters}


@pytest.mark.parametrize("operation", sorted(VALID))
def test_every_operation_is_described_to_the_model(operation: str) -> None:
    assert operation in SYSTEM_PROMPT


@pytest.mark.parametrize(
    ("operation", "parameters"),
    [
        ("object.change_stroke", {"objectIds": IDS}),  # nothing to change
        ("object.change_stroke", {"objectIds": IDS, "strokeStyle": "wavy"}),
        ("object.change_opacity", {"objectIds": IDS, "opacity": 50}),
        ("object.change_corner_radius", {"objectIds": IDS, "cornerRadius": -1}),
        ("shape.update", {"objectIds": IDS}),
        ("shape.update", {"objectIds": IDS, "points": 20}),
        ("object.move", {"objectIds": IDS, "dx": 10}),
        ("object.rotate", {"objectId": "a"}),
        ("object.resize", {"objectId": "a"}),
        ("object.resize", {"objectId": "a", "width": 500, "x": 0}),  # no positions from voice
        ("selection.scale", {"objectIds": IDS, "sx": 0}),
        ("selection.scale", {"objectIds": IDS, "sx": 2, "originX": 0, "originY": 0}),
        ("object.flip", {"objectIds": IDS, "axis": "diagonal"}),
        ("text.update", {"objectId": "a", "text": ""}),
        ("text.change_format", {"objectIds": IDS}),
        ("text.change_format", {"objectIds": IDS, "fontFamily": "Comic Sans"}),
        ("text.change_format", {"objectIds": IDS, "fontWeight": "bold"}),
        ("object.delete", {"objectIds": []}),
        ("layout.align", {"objectIds": IDS, "align": "centre"}),
        ("layout.distribute", {"objectIds": ["a", "b"], "axis": "horizontal"}),
        ("layout.position", {"objectIds": IDS}),
        (
            "layout.position",
            {"objectIds": IDS, "anchor": "top", "relativeTo": {"objectId": "b", "side": "below"}},
        ),
        ("layout.position", {"objectIds": IDS, "anchor": "middle"}),
        ("layout.position", {"objectIds": IDS, "anchor": "top", "margin": -1}),
        (
            "layout.position",
            {"objectIds": IDS, "relativeTo": {"objectId": "b", "side": "below"}, "margin": 5},
        ),
        ("layout.position", {"objectIds": IDS, "relativeTo": {"objectId": "b", "side": "under"}}),
        (
            "layout.position",
            {"objectIds": IDS, "relativeTo": {"objectId": "b", "side": "below", "x": 1}},
        ),
        ("group.create", {"objectIds": ["a"]}),
        ("document.resize", {"width": 1080.5, "height": 1920}),
        ("document.resize", {"width": 10, "height": 1920}),
        ("document.rename", {"name": "   "}),
        ("history.undo", {"steps": 3}),
        ("object.set_locked", {"objectIds": IDS, "locked": False}),
        ("object.set_visible", {"objectIds": IDS, "visible": True}),
        ("image.create", {"assetId": "x"}),
        ("layer.move_to", {"objectId": "a", "index": 0}),
    ],
)
def test_invalid_operations_are_rejected(operation: str, parameters: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        agent_response_adapter.validate_python(ready(operation, parameters))


def test_object_details_reach_the_model() -> None:
    canvas = {"width": 1080, "height": 1080, "background": "#FFFFFF"}
    shape = {"id": "r", "type": "rectangle", "label": "Rectangle", "x": 0, "y": 0, "width": 10}
    text = {"id": "t", "type": "text", "label": "Hi", "x": 0, "y": 0, "width": 10, "height": 5}
    request = AgentRequest.model_validate(
        {
            "transcript": "make the text bigger",
            "context": {
                "canvas": canvas,
                "objects": [
                    {
                        **shape,
                        "height": 5,
                        "rotation": 30,
                        "opacity": 0.5,
                        "stroke": "#000000",
                        "strokeWidth": 4,
                        "cornerRadius": 8,
                    },
                    {
                        **text,
                        "fontFamily": "Lora Variable",
                        "fontSize": 48,
                        "fontWeight": "700",
                        "fontStyle": "italic",
                        "textAlign": "center",
                    },
                ],
            },
        }
    )
    message = user_message(request)
    assert "rotated 30°, opacity 0.5, border #000000 4 px, corners 8 px" in message
    assert "font Lora Variable 48 px weight 700 italic align center" in message
