"""The envelope of a design sent for saving, checked before it is stored.

The browser stays the authority on content: it validates the whole document when it
opens one (frontend/src/features/persistence/projectFile.ts and validateDocument.ts).
The server checks only what it needs to file the design correctly (format, version, the
document's id, name, page size and `updatedAt`) and never refuses a design the browser
itself would open. The limits below mirror the browser's; keep them in step.

The summary columns are taken from the document, never from a separate field, so the
summary and the content can't disagree.

Version 4 is the *packed* form the browser stores (P-5,
frontend/src/features/persistence/packing.ts): each uploaded image is
`"image": "sha256:<64 hex>"`, kept once in object storage, instead of an embedded data
URL. Files on disk stay version 3. The images a v4 design refers to are returned with its
summary, so the save can check that every one of them was uploaded first.
"""

import json
import math
import re
from dataclasses import dataclass, field
from typing import Any, NoReturn

# frontend/src/features/persistence/projectFile.ts (files) and packing.ts (stored designs)
PROJECT_FORMAT = "voicecanvas"
PROJECT_VERSION = 3
PACKED_VERSION = 4
IMAGE_REF = re.compile(r"sha256:([0-9a-f]{64})")
# frontend/src/features/persistence/validateDocument.ts (nonEmptyId, text(100))
MAX_ID_LENGTH = 200
MAX_TIMESTAMP_LENGTH = 100
# frontend/src/features/commands/handlers/rename.ts
MAX_NAME_LENGTH = 100
# frontend/src/features/commands/validation.ts (LIMITS.maxDimension)
MAX_DIMENSION = 10_000

MESSAGES = {
    "malformed": "The request was malformed.",
    "not_a_design": "This isn't a VoiceCanvas design.",
    "newer": "This design was made with a newer version of VoiceCanvas than the server knows.",
    "id_mismatch": "The design's id doesn't match the address it was sent to.",
    "name": f"The design needs a name of at most {MAX_NAME_LENGTH} characters.",
    "size": f"The page's width and height must be greater than 0 and at most {MAX_DIMENSION} px.",
    "characters": "This design contains characters that can't be saved.",
    "images": "This design's images are damaged.",
}


class EnvelopeError(Exception):
    """A design that can't be stored; `message` is a plain sentence for the person."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


@dataclass(frozen=True)
class DesignSummary:
    name: str
    width: float
    height: float
    updated_at: str
    # The SHA-256 (hex) of every image a packed design refers to; empty for version 3.
    images: frozenset[str] = field(default_factory=frozenset)


def _fail(key: str) -> NoReturn:
    raise EnvelopeError(MESSAGES[key])


def _reject_constant(_name: str) -> NoReturn:
    # Python's json accepts NaN and Infinity; JSON (and PostgreSQL) don't.
    _fail("malformed")


def parse_save_body(body: bytes) -> dict[str, Any]:
    """`{"project": <object>}` -> the project object (not yet checked)."""
    try:
        parsed = json.loads(body, parse_constant=_reject_constant)
    except (ValueError, RecursionError):
        _fail("malformed")
    if not isinstance(parsed, dict) or set(parsed) != {"project"}:
        _fail("malformed")
    project = parsed["project"]
    if not isinstance(project, dict):
        _fail("not_a_design")
    return project


def _is_number(value: object) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _page_side(value: object) -> float:
    if not _is_number(value):
        _fail("size")
    side = float(value)  # type: ignore[arg-type]
    if not math.isfinite(side) or side <= 0 or side > MAX_DIMENSION:
        _fail("size")
    return side


def _storable(project: dict[str, Any]) -> bool:
    """PostgreSQL's JSONB can't hold a NUL character or an unpaired surrogate."""
    pending: list[object] = [project]
    while pending:
        value = pending.pop()
        if isinstance(value, dict):
            pending.extend(value.keys())
            pending.extend(value.values())
        elif isinstance(value, list):
            pending.extend(value)
        elif isinstance(value, str):
            if "\x00" in value:
                return False
            try:
                value.encode("utf-8")
            except UnicodeEncodeError:
                return False
    return True


def check_project(project: dict[str, Any], design_id: str) -> DesignSummary:
    """The design's summary, or EnvelopeError with the first problem found."""
    if project.get("format") != PROJECT_FORMAT:
        _fail("not_a_design")
    version = project.get("version")
    if not isinstance(version, int) or isinstance(version, bool) or version < 1:
        _fail("not_a_design")
    if version > PACKED_VERSION:
        _fail("newer")
    if not isinstance(project.get("savedAt"), str):
        _fail("not_a_design")
    document = project.get("document")
    if not isinstance(document, dict):
        _fail("not_a_design")

    doc_id = document.get("id")
    if not isinstance(doc_id, str) or not 0 < len(doc_id) <= MAX_ID_LENGTH:
        _fail("not_a_design")
    if doc_id != design_id:
        _fail("id_mismatch")
    name = document.get("name")
    if not isinstance(name, str) or not 0 < len(name) <= MAX_NAME_LENGTH:
        _fail("name")
    width = _page_side(document.get("width"))
    height = _page_side(document.get("height"))
    updated_at = document.get("updatedAt")
    if not isinstance(updated_at, str) or len(updated_at) > MAX_TIMESTAMP_LENGTH:
        _fail("not_a_design")
    if not _storable(project):
        _fail("characters")
    images = _image_refs(document) if version == PACKED_VERSION else frozenset[str]()
    return DesignSummary(
        name=name, width=width, height=height, updated_at=updated_at, images=images
    )


def _image_refs(document: dict[str, Any]) -> frozenset[str]:
    """Every asset of a packed design refers to its image by hash."""
    assets = document.get("assets")
    if not isinstance(assets, dict):
        _fail("not_a_design")
    hashes: set[str] = set()
    for asset in assets.values():
        ref = asset.get("image") if isinstance(asset, dict) else None
        match = IMAGE_REF.fullmatch(ref) if isinstance(ref, str) else None
        if match is None:
            _fail("images")
        hashes.add(match.group(1))
    return frozenset(hashes)
