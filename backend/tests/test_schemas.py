import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from app.agent.schemas import AgentRequest, ReadyResponse, agent_response_adapter
from app.agent.service import unknown_ids

FIXTURES = sorted((Path(__file__).parents[2] / "shared" / "fixtures" / "agent").glob("*.json"))


def ready(operation: str, parameters: dict[str, Any]) -> dict[str, Any]:
    return {"status": "ready", "operations": [{"operation": operation, "parameters": parameters}]}


def test_fixtures_exist() -> None:
    assert len(FIXTURES) >= 43


@pytest.mark.parametrize("path", FIXTURES, ids=lambda p: p.stem)
def test_fixture_matches_the_contract(path: Path) -> None:
    fixture = json.loads(path.read_text(encoding="utf-8"))
    request = AgentRequest.model_validate(fixture["request"])
    response = agent_response_adapter.validate_python(fixture["response"])
    # Round trip: the request parses losslessly; what the backend sends is exactly the
    # fixture (camelCase, no nulls).
    assert request.model_dump(by_alias=True, exclude_unset=True, mode="json") == fixture["request"]
    assert response.to_wire() == fixture["response"]
    # Every object an answer refers to is in the request's context.
    assert unknown_ids(response, request.object_ids()) == []


def test_rectangle_wire_names_are_camel_case() -> None:
    response = agent_response_adapter.validate_python(
        ready("shape.create", {"shape": "rectangle", "strokeWidth": 2, "cornerRadius": 8})
    )
    assert isinstance(response, ReadyResponse)
    assert response.to_wire()["operations"] == [
        {
            "operation": "shape.create",
            "parameters": {"shape": "rectangle", "strokeWidth": 2.0, "cornerRadius": 8.0},
        }
    ]


def test_nulls_from_the_model_are_dropped() -> None:
    response = agent_response_adapter.validate_python(
        ready("shape.create", {"shape": "circle", "x": None, "fill": "#00f"})
    )
    assert response.to_wire()["operations"][0]["parameters"] == {"shape": "circle", "fill": "#00f"}


@pytest.mark.parametrize(
    "bad",
    [
        ready("object.set_locked", {"objectIds": ["a"], "locked": False}),  # never for voice
        ready("shape.create", {"shape": "rectangle", "onClick": "alert(1)"}),  # unknown field
        ready("shape.create", {"shape": "hexagon"}),
        ready("shape.create", {"shape": "rectangle", "fill": "red"}),  # not hex
        ready("shape.create", {"shape": "rectangle", "width": 0}),
        ready("shape.create", {"shape": "rectangle", "width": 20000}),
        ready("shape.create", {"shape": "circle", "cornerRadius": 4}),  # rectangles only
        ready("shape.create", {"shape": "rectangle", "points": 5}),  # stars only
        ready("shape.create", {"shape": "rectangle", "opacity": 50}),
        ready("text.create", {"fontSize": 40}),  # text missing
        ready("text.create", {"text": "Hi", "fontWeight": "bold"}),
        ready("document.set_background", {"color": "#12345"}),
        ready("object.change_fill", {"objectIds": [], "fill": "#000000"}),
        ready("object.change_fill", {"objectIds": ["a"]}),
        ready("object.change_fill", {"objectIds": ["a"], "fill": "blue"}),
        ready("object.change_fill", {"objectIds": ["a"] * 51, "fill": "#000000"}),
        {"status": "ready", "operations": []},
        {
            "status": "ready",
            "operations": [ready("document.set_background", {"color": "#000"})] * 2,
        },
        {"status": "done"},
        {"status": "unsupported"},
        {"status": "unsupported", "message": "x", "extra": True},
    ],
)
def test_invalid_responses_are_rejected(bad: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        agent_response_adapter.validate_python(bad)


def test_request_transcript_is_trimmed_and_bounded() -> None:
    context = {"canvas": {"width": 1080, "height": 1080, "background": "#FFFFFF"}}
    assert (
        AgentRequest.model_validate({"transcript": "  hi  ", "context": context}).transcript == "hi"
    )
    for transcript in ["", "   ", "x" * 501]:
        with pytest.raises(ValidationError):
            AgentRequest.model_validate({"transcript": transcript, "context": context})
    with pytest.raises(ValidationError):
        AgentRequest.model_validate({"transcript": "hi", "context": context, "debug": True})


def test_context_limits() -> None:
    def request(**context: Any) -> dict[str, Any]:
        canvas = {"width": 1080, "height": 1080, "background": "#FFFFFF"}
        return {"transcript": "hi", "context": {"canvas": canvas, **context}}

    obj = {"id": "a", "type": "circle", "label": "Circle", "x": 0, "y": 0, "width": 1, "height": 1}
    AgentRequest.model_validate(request(objects=[obj] * 150))
    for bad in [
        request(objects=[obj] * 151),
        request(objects=[{**obj, "imageData": "data:..."}]),
        request(objects=[{**obj, "label": "x" * 101}]),
        request(pronounTargets=["x" * 101]),
    ]:
        with pytest.raises(ValidationError):
            AgentRequest.model_validate(bad)
    turn = {"question": "Which?", "answer": "Left"}
    AgentRequest.model_validate({**request(), "conversation": [turn] * 3})
    with pytest.raises(ValidationError):
        AgentRequest.model_validate({**request(), "conversation": [turn] * 4})
