import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from app.agent.schemas import AgentRequest, ReadyResponse, agent_response_adapter

FIXTURES = sorted((Path(__file__).parents[2] / "shared" / "fixtures" / "agent").glob("*.json"))


def ready(operation: str, parameters: dict[str, Any]) -> dict[str, Any]:
    return {"status": "ready", "operations": [{"operation": operation, "parameters": parameters}]}


def test_fixtures_exist() -> None:
    assert len(FIXTURES) >= 6


@pytest.mark.parametrize("path", FIXTURES, ids=lambda p: p.stem)
def test_fixture_matches_the_contract(path: Path) -> None:
    fixture = json.loads(path.read_text(encoding="utf-8"))
    request = AgentRequest.model_validate(fixture["request"])
    response = agent_response_adapter.validate_python(fixture["response"])
    # Round trip: what the backend sends is exactly the fixture (camelCase, no nulls).
    assert request.to_wire() == fixture["request"]
    assert response.to_wire() == fixture["response"]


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
        ready("object.delete", {"objectIds": ["a"]}),  # not in the allowlist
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
