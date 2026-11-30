"""Structured logs: one `key=value` line per event, under the "voicecanvas" logger.

Privacy: what people say and what their design contains is never logged, unless
VOICECANVAS_LOG_TRANSCRIPTS=true (local debugging only).
"""

import logging
import sys

from app.config import Settings

LOGGER_NAME = "voicecanvas"
_HANDLER_NAME = "voicecanvas-stream"


def configure_logging(settings: Settings) -> None:
    """Idempotent: a second app (tests) reuses the handler instead of adding another."""
    logger = logging.getLogger(LOGGER_NAME)
    logger.setLevel(settings.log_level)
    if not any(handler.get_name() == _HANDLER_NAME for handler in logger.handlers):
        handler = logging.StreamHandler(sys.stderr)
        handler.set_name(_HANDLER_NAME)
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
        logger.addHandler(handler)
    # Our own handler prints it; don't print it twice through the root logger.
    logger.propagate = False


def _value(value: object) -> str:
    text = str(value)
    if text == "" or any(char.isspace() for char in text) or '"' in text or "=" in text:
        return '"' + text.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n") + '"'
    return text


def fields(**values: object) -> str:
    """`a=1 b="two words"`; None values are left out."""
    return " ".join(f"{key}={_value(value)}" for key, value in values.items() if value is not None)
