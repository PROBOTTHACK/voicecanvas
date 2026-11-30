"""The agent contract (docs/VOICE_BACKEND_PLAN.md, "Contract"), mirrored by
``frontend/src/services/agent/agentClient.ts`` and checked from both sides by
``shared/fixtures/agent/*.json``.

Field names are camelCase on the wire. Every model forbids unknown fields. These checks
only make bad answers fail early (and trigger a retry); the browser re-validates every
operation in its command engine and stays the final authority.
"""

from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter, model_validator
from pydantic.alias_generators import to_camel

HexColor = Annotated[str, StringConstraints(pattern=r"^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")]
Coordinate = Annotated[float, Field(ge=-10_000, le=10_000)]
Dimension = Annotated[float, Field(gt=0, le=10_000)]
Rotation = Annotated[float, Field(ge=-360, le=360)]
Opacity = Annotated[float, Field(ge=0, le=1)]


class ContractModel(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        alias_generator=to_camel,
        populate_by_name=True,
    )

    def to_wire(self) -> dict[str, Any]:
        return self.model_dump(by_alias=True, exclude_none=True, mode="json")


# --- Request ---------------------------------------------------------------------------


class CanvasContext(ContractModel):
    width: Annotated[int, Field(ge=16, le=10_000)]
    height: Annotated[int, Field(ge=16, le=10_000)]
    background: HexColor


ObjectId = Annotated[str, StringConstraints(min_length=1, max_length=100)]
ShortText = Annotated[str, StringConstraints(max_length=300)]


class ContextObject(ContractModel):
    """One visible object as the agent sees it (built by the browser's buildEditorContext)."""

    id: ObjectId
    type: Annotated[str, StringConstraints(min_length=1, max_length=20)]
    label: Annotated[str, StringConstraints(max_length=100)]
    parent_id: ObjectId | None = None
    x: float
    y: float
    width: float
    height: float
    color: Annotated[str, StringConstraints(max_length=30)] | None = None
    locked: Literal[True] | None = None
    selected: Literal[True] | None = None


class EditorContext(ContractModel):
    """What the agent may know about the design."""

    canvas: CanvasContext
    selected_object_ids: Annotated[list[ObjectId], Field(max_length=500)] = []
    entered_group_id: ObjectId | None = None
    last_created_object_id: ObjectId | None = None
    # What "it / this / that" means right now, computed by the browser.
    pronoun_targets: Annotated[list[ObjectId], Field(max_length=500)] = []
    objects: Annotated[list[ContextObject], Field(max_length=150)] = []


class ClarificationTurn(ContractModel):
    question: Annotated[str, StringConstraints(min_length=1, max_length=300)]
    answer: Annotated[str, StringConstraints(min_length=1, max_length=500)]


MAX_CLARIFICATIONS = 3


class AgentRequest(ContractModel):
    transcript: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
    ]
    context: EditorContext
    conversation: (
        Annotated[list[ClarificationTurn], Field(max_length=MAX_CLARIFICATIONS)] | None
    ) = None

    def object_ids(self) -> set[str]:
        return {obj.id for obj in self.context.objects}


# --- Operations (the voice allowlist) ---------------------------------------------------

BoxShape = Literal["rectangle", "circle", "triangle", "polygon", "star"]

# Parameters only some shapes accept (the engine has the same rule).
_ONLY_FOR: dict[str, tuple[str, ...]] = {
    "corner_radius": ("rectangle",),
    "sides": ("polygon",),
    "points": ("star",),
}


class ShapeCreateParams(ContractModel):
    shape: BoxShape
    x: Coordinate | None = None
    y: Coordinate | None = None
    width: Dimension | None = None
    height: Dimension | None = None
    rotation: Rotation | None = None
    opacity: Opacity | None = None
    fill: HexColor | None = None
    stroke: HexColor | None = None
    stroke_width: Annotated[float, Field(ge=0, le=1000)] | None = None
    corner_radius: Annotated[float, Field(ge=0, le=5000)] | None = None
    sides: Annotated[int, Field(ge=3, le=12)] | None = None
    points: Annotated[int, Field(ge=3, le=12)] | None = None

    @model_validator(mode="after")
    def shape_specific_fields(self) -> Self:
        for field, shapes in _ONLY_FOR.items():
            if getattr(self, field) is not None and self.shape not in shapes:
                raise ValueError(f"{to_camel(field)} is only for {' or '.join(shapes)} shapes")
        return self


class ShapeCreate(ContractModel):
    operation: Literal["shape.create"]
    parameters: ShapeCreateParams


FontWeight = Literal["100", "200", "300", "400", "500", "600", "700", "800", "900"]


class TextCreateParams(ContractModel):
    text: Annotated[str, StringConstraints(min_length=1, max_length=500)]
    x: Coordinate | None = None
    y: Coordinate | None = None
    font_size: Annotated[float, Field(ge=1, le=1000)] | None = None
    font_weight: FontWeight | None = None
    font_style: Literal["normal", "italic"] | None = None
    fill: HexColor | None = None
    text_align: Literal["left", "center", "right"] | None = None


class TextCreate(ContractModel):
    operation: Literal["text.create"]
    parameters: TextCreateParams


class SetBackgroundParams(ContractModel):
    color: HexColor


class SetBackground(ContractModel):
    operation: Literal["document.set_background"]
    parameters: SetBackgroundParams


class ChangeFillParams(ContractModel):
    object_ids: Annotated[list[ObjectId], Field(min_length=1, max_length=50)]
    fill: HexColor


class ChangeFill(ContractModel):
    operation: Literal["object.change_fill"]
    parameters: ChangeFillParams


VoiceOperation = Annotated[
    ShapeCreate | TextCreate | SetBackground | ChangeFill,
    Field(discriminator="operation"),
]

ALLOWED_OPERATIONS = (
    "shape.create",
    "text.create",
    "document.set_background",
    "object.change_fill",
)


def target_ids(operation: ShapeCreate | TextCreate | SetBackground | ChangeFill) -> list[str]:
    """The existing objects an operation refers to (none for creations)."""
    if isinstance(operation, ChangeFill):
        return list(operation.parameters.object_ids)
    return []


# --- Response --------------------------------------------------------------------------


class ReadyResponse(ContractModel):
    status: Literal["ready"]
    # One operation per utterance until atomic batches (V-6).
    operations: Annotated[list[VoiceOperation], Field(min_length=1, max_length=1)]
    message: Annotated[str, StringConstraints(max_length=200)] | None = None


class ClarificationOption(ContractModel):
    id: Annotated[str, StringConstraints(min_length=1, max_length=100)]
    label: Annotated[str, StringConstraints(min_length=1, max_length=100)]


class ClarificationResponse(ContractModel):
    status: Literal["clarification_required"]
    clarification_question: Annotated[str, StringConstraints(min_length=1, max_length=300)]
    options: Annotated[list[ClarificationOption], Field(max_length=6)] | None = None


class UnsupportedResponse(ContractModel):
    status: Literal["unsupported"]
    message: Annotated[str, StringConstraints(min_length=1, max_length=300)]


AgentResponse = Annotated[
    ReadyResponse | ClarificationResponse | UnsupportedResponse,
    Field(discriminator="status"),
]

agent_response_adapter: TypeAdapter[ReadyResponse | ClarificationResponse | UnsupportedResponse] = (
    TypeAdapter(AgentResponse)
)
