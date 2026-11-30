"""Does an agent answer meet a golden expectation? (format: shared/golden/build_golden.py)

`match(expect, answer)` returns the reasons it doesn't (empty list = pass).
`canonical_answer(expect)` builds one answer that meets it (used to check the golden set
itself against the backend's validation, without calling a model).
"""

import math
from typing import Any

JSON = dict[str, Any]
MATCHER_KEYS = {
    "min",
    "max",
    "near",
    "tolerance",
    "set",
    "oneOf",
    "optional",
    "ci",
    "contains",
    "absent",
}
_MISSING = object()


def _is_matcher(spec: object) -> bool:
    return isinstance(spec, dict) and bool(spec) and set(spec) <= MATCHER_KEYS


def _rgb(hex_colour: str) -> tuple[int, int, int] | None:
    text = hex_colour.strip().lstrip("#")
    if len(text) == 3:
        text = "".join(ch * 2 for ch in text)
    if len(text) != 6:
        return None
    try:
        return int(text[0:2], 16), int(text[2:4], 16), int(text[4:6], 16)
    except ValueError:
        return None


def _equal(expected: object, actual: object) -> bool:
    if isinstance(expected, bool) or isinstance(actual, bool):
        return expected is actual
    if isinstance(expected, (int, float)) and isinstance(actual, (int, float)):
        return math.isclose(expected, actual, abs_tol=0.01)
    if isinstance(expected, str) and isinstance(actual, str) and expected.startswith("#"):
        return expected.upper() == actual.upper()
    return expected == actual


def _value(spec: object, actual: object, where: str) -> list[str]:
    """Reasons `actual` (or _MISSING) doesn't meet `spec`."""
    if _is_matcher(spec):
        assert isinstance(spec, dict)
        if spec.get("absent"):
            return [] if actual is _MISSING else [f"{where}: expected nothing, got {actual!r}"]
        if "optional" in spec:
            return [] if actual is _MISSING else _value(spec["optional"], actual, where)
        if actual is _MISSING:
            return [f"{where}: missing"]
        if "set" in spec:
            ok = isinstance(actual, list) and sorted(map(str, actual)) == sorted(
                map(str, spec["set"])
            )
            return [] if ok else [f"{where}: expected {sorted(spec['set'])}, got {actual!r}"]
        if "oneOf" in spec:
            ok = any(_equal(choice, actual) for choice in spec["oneOf"])
            return [] if ok else [f"{where}: expected one of {spec['oneOf']!r}, got {actual!r}"]
        if "ci" in spec:
            ok = (
                isinstance(actual, str)
                and actual.strip().casefold() == str(spec["ci"]).strip().casefold()
            )
            return [] if ok else [f"{where}: expected {spec['ci']!r}, got {actual!r}"]
        if "contains" in spec:
            ok = isinstance(actual, str) and str(spec["contains"]).casefold() in actual.casefold()
            return (
                []
                if ok
                else [f"{where}: expected text containing {spec['contains']!r}, got {actual!r}"]
            )
        if "near" in spec:
            want, got = _rgb(str(spec["near"])), _rgb(actual) if isinstance(actual, str) else None
            if want is None or got is None:
                return [f"{where}: expected a colour near {spec['near']}, got {actual!r}"]
            distance = math.dist(want, got)
            ok = distance <= spec.get("tolerance", 120)
            return (
                []
                if ok
                else [f"{where}: {actual} is not close to {spec['near']} (distance {distance:.0f})"]
            )
        if "min" in spec or "max" in spec:
            ok = isinstance(actual, (int, float)) and not isinstance(actual, bool)
            ok = ok and spec.get("min", -math.inf) <= actual <= spec.get("max", math.inf)
            return (
                []
                if ok
                else [
                    f"{where}: expected {spec.get('min', '…')}–{spec.get('max', '…')}, "
                    f"got {actual!r}"
                ]
            )
        return [f"{where}: unknown matcher {spec!r}"]
    if isinstance(spec, dict):
        # A nested spec (e.g. relativeTo): only the listed keys are checked.
        if not isinstance(actual, dict):
            return [f"{where}: expected an object, got {actual!r}"]
        return [
            r
            for key, sub in spec.items()
            for r in _value(sub, actual.get(key, _MISSING), f"{where}.{key}")
        ]
    if actual is _MISSING:
        return [f"{where}: missing (expected {spec!r})"]
    return [] if _equal(spec, actual) else [f"{where}: expected {spec!r}, got {actual!r}"]


def _operations(expected: list[JSON], actual: list[Any]) -> list[str]:
    if len(actual) != len(expected):
        names = [str(op.get("operation")) if isinstance(op, dict) else str(op) for op in actual]
        want = [str(e["operation"]) for e in expected]
        return [f"expected {len(expected)} operation(s) {want}, got {len(actual)}: {names}"]
    reasons: list[str] = []
    for index, (spec, got) in enumerate(zip(expected, actual, strict=True), start=1):
        if not isinstance(got, dict):
            reasons.append(f"operation {index}: not an object")
            continue
        names = spec["operation"] if isinstance(spec["operation"], list) else [spec["operation"]]
        if got.get("operation") not in names:
            reasons.append(
                f"operation {index}: expected {' or '.join(names)}, got {got.get('operation')}"
            )
            continue
        params = got.get("parameters") or {}
        for key, sub in spec.get("params", {}).items():
            reasons.extend(_value(sub, params.get(key, _MISSING), f"operation {index} {key}"))
    return reasons


def match(expect: JSON, answer: JSON) -> list[str]:
    statuses = expect["status"] if isinstance(expect["status"], list) else [expect["status"]]
    status = answer.get("status")
    if status not in statuses:
        detail = answer.get("message") or answer.get("clarificationQuestion") or ""
        return [
            f"expected status {' or '.join(statuses)}, got {status}"
            + (f" ({detail})" if detail else "")
        ]
    if status == "clarification_required" and "options" in expect:
        spec = expect["options"]
        option_ids = [o.get("id") for o in answer.get("options") or [] if isinstance(o, dict)]
        reasons = []
        if len(option_ids) < spec.get("min", 0):
            reasons.append(f"expected at least {spec['min']} options, got {len(option_ids)}")
        stray = [i for i in option_ids if i not in spec.get("subsetOf", option_ids)]
        if stray:
            reasons.append(f"options not among {spec['subsetOf']}: {stray}")
        return reasons
    if status != "ready":
        return []
    operations = answer.get("operations") or []
    alternatives = expect.get("anyOf") or [expect.get("operations", [])]
    attempts = [_operations(alternative, operations) for alternative in alternatives]
    if any(not reasons for reasons in attempts):
        return []
    return (
        min(attempts, key=len)
        if len(attempts) == 1
        else [f"alternative {i + 1}: {'; '.join(r)}" for i, r in enumerate(attempts)]
    )


# --- one answer that meets an expectation ---------------------------------------------------------


def _canonical(spec: object) -> object:
    if _is_matcher(spec):
        assert isinstance(spec, dict)
        if spec.get("absent"):
            return _MISSING
        for key in ("optional", "ci", "contains", "near"):
            if key in spec:
                return _canonical(spec[key]) if key == "optional" else spec[key]
        if "set" in spec:
            return list(spec["set"])
        if "oneOf" in spec:
            return spec["oneOf"][0]
        low, high = spec.get("min"), spec.get("max")
        if low is not None and high is not None:
            return round((low + high) / 2, 2)
        return low if low is not None else high
    if isinstance(spec, dict):
        nested = {key: _canonical(sub) for key, sub in spec.items()}
        return {key: value for key, value in nested.items() if value is not _MISSING}
    return spec


def canonical_answer(expect: JSON) -> JSON:
    status = expect["status"][0] if isinstance(expect["status"], list) else expect["status"]
    if status == "unsupported":
        return {"status": "unsupported", "message": "That isn't available yet."}
    if status == "clarification_required":
        spec = expect.get("options", {})
        chosen = spec.get("subsetOf", [])[: max(spec.get("min", 0), 2)]
        options = [{"id": i, "label": f"Option {n}"} for n, i in enumerate(chosen, start=1)]
        return {
            "status": status,
            "clarificationQuestion": "Which one?",
            **({"options": options} if options else {}),
        }
    alternative = (expect.get("anyOf") or [expect["operations"]])[0]
    operations = []
    for spec in alternative:
        name = spec["operation"][0] if isinstance(spec["operation"], list) else spec["operation"]
        params = {key: _canonical(sub) for key, sub in spec.get("params", {}).items()}
        operations.append(
            {
                "operation": name,
                "parameters": {k: v for k, v in params.items() if v is not _MISSING},
            }
        )
    return {"status": "ready", "operations": operations}
