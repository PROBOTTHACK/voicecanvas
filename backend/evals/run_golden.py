"""Measures the configured model against the golden set (shared/golden/golden.json).

Calls the real provider from backend/.env, so it spends free-tier quota and is never part
of the test suite. Run from backend/:

    python -m uv run python -m evals.run_golden                 # all ~100 cases
    python -m uv run python -m evals.run_golden --only position --only multi
    python -m uv run python -m evals.run_golden --delay 4       # slower, for tighter limits

Writes a Markdown report to backend/evals/reports/ (git-ignored) and prints a summary.
"""

import argparse
import asyncio
import json
import statistics
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

from app.agent.providers.base import LLMProvider, ProviderError
from app.agent.schemas import AgentRequest
from app.agent.service import InterpretStats, interpret
from app.config import get_settings
from app.main import provider_from_settings
from evals.matching import match

ROOT = Path(__file__).resolve().parents[2]
GOLDEN = ROOT / "shared" / "golden" / "golden.json"
REPORTS = Path(__file__).resolve().parent / "reports"


@dataclass
class Outcome:
    case: dict[str, Any]
    passed: bool
    reasons: list[str]
    answer: dict[str, Any] | None
    seconds: float
    stats: InterpretStats = field(default_factory=InterpretStats)


def request_of(case: dict[str, Any]) -> AgentRequest:
    payload: dict[str, Any] = {"transcript": case["transcript"], "context": case["context"]}
    if "conversation" in case:
        payload["conversation"] = case["conversation"]
    return AgentRequest.model_validate(payload)


async def run_case(case: dict[str, Any], provider: LLMProvider, timeout: float) -> Outcome:
    stats = InterpretStats()
    started = time.perf_counter()
    for attempt in range(2):
        try:
            result = await asyncio.wait_for(interpret(request_of(case), provider, stats), timeout)
        except ProviderError as error:
            if error.kind == "rate_limited" and attempt == 0:
                print("  rate limited by the provider; waiting 30 s and trying once more")
                await asyncio.sleep(30)
                continue
            reason = f"provider error: {error.kind} ({error.detail[:120]})"
            return Outcome(case, False, [reason], None, time.perf_counter() - started, stats)
        except TimeoutError:
            return Outcome(case, False, ["timed out"], None, time.perf_counter() - started, stats)
        answer = result.to_wire()
        reasons = match(case["expect"], answer)
        return Outcome(case, not reasons, reasons, answer, time.perf_counter() - started, stats)
    return Outcome(case, False, ["rate limited twice"], None, time.perf_counter() - started, stats)


def report(outcomes: list[Outcome], model: str) -> str:
    passed = sum(o.passed for o in outcomes)
    lines = [
        f"# Golden set report: {datetime.now():%Y-%m-%d %H:%M}",
        "",
        f"Model `{model}`: **{passed}/{len(outcomes)} correct ({passed / len(outcomes):.0%})**.",
        "",
    ]
    seconds = sorted(o.seconds for o in outcomes)
    p95 = seconds[min(len(seconds) - 1, int(len(seconds) * 0.95))]
    tokens_in = sum(o.stats.prompt_tokens for o in outcomes)
    tokens_out = sum(o.stats.completion_tokens for o in outcomes)
    retries = sum(max(0, o.stats.attempts - 1) for o in outcomes)
    lines += [
        f"- Latency: median {statistics.median(seconds):.2f} s, p95 {p95:.2f} s",
        f"- Tokens: {tokens_in} in, {tokens_out} out (as reported by the provider)",
        f"- Answers that needed a second try after failing validation: {retries}",
        "",
        "| Category | Correct |",
        "|---|---|",
    ]
    categories: dict[str, list[Outcome]] = {}
    for o in outcomes:
        categories.setdefault(o.case["category"], []).append(o)
    for name, group in categories.items():
        ok = sum(o.passed for o in group)
        lines.append(f"| {name} | {ok}/{len(group)} |")
    failures = [o for o in outcomes if not o.passed]
    lines += ["", f"## Failures ({len(failures)})", ""]
    for o in failures:
        lines += [
            f"### {o.case['id']}: “{o.case['transcript']}”",
            "",
            *[f"- {reason}" for reason in o.reasons],
            "",
            "Expected:",
            "```json",
            json.dumps(o.case["expect"], indent=2),
            "```",
            "Got:",
            "```json",
            json.dumps(o.answer, indent=2) if o.answer is not None else "(no answer)",
            "```",
            "",
        ]
    return "\n".join(lines)


async def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--only", action="append", help="run only this category (repeatable)")
    parser.add_argument(
        "--delay", type=float, default=2.5, help="seconds between requests (default 2.5)"
    )
    parser.add_argument("--limit", type=int, help="run at most this many cases")
    args = parser.parse_args(argv)

    settings = get_settings()
    provider = provider_from_settings(settings)
    if provider is None:
        print(
            "No LLM is configured. Put VOICECANVAS_LLM_API_KEY in backend/.env "
            "(see backend/README.md)."
        )
        return 2

    cases: list[dict[str, Any]] = json.loads(GOLDEN.read_text(encoding="utf-8"))
    if args.only:
        cases = [c for c in cases if c["category"] in args.only]
    if args.limit:
        cases = cases[: args.limit]
    if not cases:
        print("No cases selected.")
        return 2

    print(f"Running {len(cases)} cases against {settings.llm_model} ({settings.llm_base_url})")
    outcomes: list[Outcome] = []
    for index, case in enumerate(cases, start=1):
        outcome = await run_case(case, provider, settings.llm_timeout_seconds)
        outcomes.append(outcome)
        mark = "ok  " if outcome.passed else "FAIL"
        print(f"[{index:3}/{len(cases)}] {mark} {case['id']:<16} {case['transcript']}")
        if not outcome.passed:
            for reason in outcome.reasons[:3]:
                print(f"           - {reason}")
        if index < len(cases):
            await asyncio.sleep(args.delay)

    REPORTS.mkdir(exist_ok=True)
    path = REPORTS / f"golden-{datetime.now():%Y%m%d-%H%M%S}.md"
    path.write_text(report(outcomes, settings.llm_model), encoding="utf-8")
    passed = sum(o.passed for o in outcomes)
    print(f"\n{passed}/{len(outcomes)} correct ({passed / len(outcomes):.0%}). Report: {path}")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
