"""The golden set (shared/golden/golden.json) checked without a model: every case is a valid
request, and an answer meeting its expectation passes the backend's own validation."""

import json
from pathlib import Path
from typing import Any

import pytest

from app.agent.schemas import AgentRequest
from app.agent.service import parse_reply
from evals.matching import canonical_answer, match

GOLDEN = json.loads(
    (Path(__file__).parents[2] / "shared" / "golden" / "golden.json").read_text(encoding="utf-8")
)


def test_about_a_hundred_cases_in_every_category() -> None:
    assert len(GOLDEN) >= 100
    assert len({c["id"] for c in GOLDEN}) == len(GOLDEN)
    categories = {c["category"] for c in GOLDEN}
    assert categories >= {
        "create",
        "references",
        "transform",
        "position",
        "multi",
        "unsupported",
        "injection",
    }


@pytest.mark.parametrize("case", GOLDEN, ids=[c["id"] for c in GOLDEN])
def test_case_is_valid_and_satisfiable(case: dict[str, Any]) -> None:
    payload = {"transcript": case["transcript"], "context": case["context"]}
    if "conversation" in case:
        payload["conversation"] = case["conversation"]
    request = AgentRequest.model_validate(payload)
    answer = canonical_answer(case["expect"])
    validated = parse_reply(json.dumps(answer), request.object_ids())
    assert not isinstance(validated, str), f"{case['id']}: {validated}"
    assert match(case["expect"], validated.to_wire()) == []
