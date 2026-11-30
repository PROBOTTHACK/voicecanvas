"""A small in-memory sliding-window limiter (one process; enough for a prototype)."""

import time
from collections import defaultdict, deque
from collections.abc import Callable
from datetime import UTC, date, datetime


class RateLimiter:
    def __init__(
        self,
        limit: int,
        window_seconds: float = 60.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._limit = limit
        self._window = window_seconds
        self._clock = clock
        self._hits: defaultdict[str, deque[float]] = defaultdict(deque)

    def allow(self, key: str) -> bool:
        now = self._clock()
        hits = self._hits[key]
        while hits and now - hits[0] >= self._window:
            hits.popleft()
        if len(hits) >= self._limit:
            return False
        hits.append(now)
        return True


def _utc_today() -> date:
    return datetime.now(UTC).date()


class DailyBudget:
    """All agent requests together, per UTC day: a ceiling for the shared provider quota."""

    def __init__(self, limit: int, today: Callable[[], date] = _utc_today) -> None:
        self._limit = limit
        self._today = today
        self._day = today()
        self._used = 0

    def allow(self) -> bool:
        day = self._today()
        if day != self._day:
            self._day = day
            self._used = 0
        if self._used >= self._limit:
            return False
        self._used += 1
        return True


class FailureCounter:
    """Counts failures per key in a sliding window (e.g. wrong passwords per email):
    `blocked` checks without counting, `record` counts one failure, `clear` forgets them."""

    def __init__(
        self,
        limit: int,
        window_seconds: float,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._limit = limit
        self._window = window_seconds
        self._clock = clock
        self._hits: defaultdict[str, deque[float]] = defaultdict(deque)

    def blocked(self, key: str) -> bool:
        now = self._clock()
        hits = self._hits[key]
        while hits and now - hits[0] >= self._window:
            hits.popleft()
        return len(hits) >= self._limit

    def record(self, key: str) -> None:
        self._hits[key].append(self._clock())

    def clear(self, key: str) -> None:
        self._hits.pop(key, None)
