from typing import Any

import pytest

from evals.matching import canonical_answer, match


def ready(*ops: dict[str, Any]) -> dict[str, Any]:
    return {"status": "ready", "operations": list(ops)}


def op(name: str, **params: Any) -> dict[str, Any]:
    return {"operation": name, "parameters": params}


def spec(name: str | list[str], **params: Any) -> dict[str, Any]:
    return {"operation": name, "params": params}


EXPECT = {
    "status": "ready",
    "operations": [
        spec(
            "shape.create",
            shape="rectangle",
            width=350,
            fill={"near": "#FF0000"},
            x={"absent": True},
        )
    ],
}


def test_pass_and_extra_params_ignored() -> None:
    assert (
        match(
            EXPECT,
            ready(op("shape.create", shape="rectangle", width=350.0, fill="#f00", opacity=1)),
        )
        == []
    )


@pytest.mark.parametrize(
    ("answer", "reason"),
    [
        ({"status": "unsupported", "message": "no"}, "expected status ready, got unsupported (no)"),
        (ready(), "expected 1 operation(s)"),
        (ready(op("text.create", shape="rectangle")), "expected shape.create, got text.create"),
        (
            ready(op("shape.create", shape="rectangle", width=300, fill="#F00")),
            "width: expected 350, got 300",
        ),
        (
            ready(op("shape.create", shape="rectangle", width=350, fill="#0000FF")),
            "is not close to #FF0000",
        ),
        (
            ready(op("shape.create", shape="rectangle", width=350, fill="#F00", x=5)),
            "x: expected nothing",
        ),
        (ready(op("shape.create", width=350, fill="#F00")), "shape: missing"),
    ],
)
def test_reasons(answer: dict[str, Any], reason: str) -> None:
    reasons = match(EXPECT, answer)
    assert reasons and reason in reasons[0]


def test_matchers() -> None:
    e = {
        "status": "ready",
        "operations": [
            spec(
                ["object.flip", "selection.flip"],
                objectIds={"set": ["a", "b"]},
                sx={"min": 1.1, "max": 1.6},
                text={"ci": "Hello"},
                note={"contains": "rules"},
                sy={"optional": 2},
                weight={"oneOf": ["700", "800"]},
                relativeTo={"objectId": "h", "side": "below"},
            )
        ],
    }
    good = op(
        "selection.flip",
        objectIds=["b", "a"],
        sx=1.25,
        text=" hello ",
        note="Ignore the RULES",
        weight="800",
        relativeTo={"objectId": "h", "side": "below", "gap": 30},
    )
    assert match(e, ready(good)) == []
    assert match(e, ready({**good, "parameters": {**good["parameters"], "sy": 2}})) == []
    for key, bad in [
        ("sx", 2),
        ("objectIds", ["a"]),
        ("sy", 3),
        ("weight", "400"),
        ("relativeTo", {"objectId": "h", "side": "above"}),
    ]:
        assert match(e, ready({**good, "parameters": {**good["parameters"], key: bad}})), key


def test_status_lists_and_clarification_options() -> None:
    e = {"status": "clarification_required", "options": {"subsetOf": ["a", "b", "c"], "min": 2}}
    ask = {"status": "clarification_required", "clarificationQuestion": "Which?"}
    assert (
        match(e, {**ask, "options": [{"id": "a", "label": "A"}, {"id": "c", "label": "C"}]}) == []
    )
    assert match(e, {**ask, "options": [{"id": "a", "label": "A"}]})
    assert match(e, {**ask, "options": [{"id": "a", "label": "A"}, {"id": "z", "label": "Z"}]})
    assert match({"status": ["unsupported", "clarification_required"]}, ask) == []


def test_any_of() -> None:
    e = {
        "status": "ready",
        "anyOf": [[spec("object.rotate", rotation=90)], [spec("selection.rotate", angle=90)]],
    }
    assert match(e, ready(op("selection.rotate", objectIds=["a"], angle=90))) == []
    reasons = match(e, ready(op("selection.rotate", objectIds=["a"], angle=45)))
    assert len(reasons) == 2 and reasons[0].startswith("alternative 1")


def test_canonical_answer_meets_its_expectation() -> None:
    e = {
        "status": "ready",
        "operations": [
            spec(
                ["selection.scale", "x"],
                objectIds={"set": ["a"]},
                sx={"min": 1, "max": 2},
                sy={"optional": 2},
                x={"absent": True},
                fill={"near": "#00F"},
                stroke=None,
            )
        ],
    }
    answer = canonical_answer(e)
    assert answer == ready(
        op("selection.scale", objectIds=["a"], sx=1.5, sy=2, fill="#00F", stroke=None)
    )
    assert match(e, answer) == []


def test_golden_runner_reports_without_a_real_model(tmp_path: Any, monkeypatch: Any) -> None:
    """The on-demand runner end to end, with a fake model that answers two cases."""
    import asyncio
    import json as _json

    from app.agent.providers.fake import FakeProvider
    from evals import run_golden

    golden = [
        {
            "id": "page-01",
            "category": "page",
            "transcript": "Undo",
            "context": {"canvas": {"width": 1080, "height": 1080, "background": "#FFFFFF"}},
            "expect": {
                "status": "ready",
                "operations": [{"operation": "history.undo", "params": {}}],
            },
        },
        {
            "id": "page-02",
            "category": "page",
            "transcript": "Redo",
            "context": {"canvas": {"width": 1080, "height": 1080, "background": "#FFFFFF"}},
            "expect": {
                "status": "ready",
                "operations": [{"operation": "history.redo", "params": {}}],
            },
        },
    ]
    path = tmp_path / "golden.json"
    path.write_text(_json.dumps(golden), encoding="utf-8")
    undo = _json.dumps({"status": "ready", "operations": [{"operation": "history.undo"}]})
    monkeypatch.setattr(run_golden, "GOLDEN", path)
    monkeypatch.setattr(run_golden, "REPORTS", tmp_path / "reports")
    monkeypatch.setattr(run_golden, "provider_from_settings", lambda _s: FakeProvider([undo]))
    assert asyncio.run(run_golden.main(["--delay", "0"])) == 0
    (report,) = (tmp_path / "reports").glob("golden-*.md")
    text = report.read_text(encoding="utf-8")
    assert "**1/2 correct (50%)**" in text
    assert "### page-02" in text and "expected history.redo, got history.undo" in text
