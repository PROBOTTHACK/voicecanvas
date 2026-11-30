"""The agent contract (docs/VOICE_BACKEND_PLAN.md, "Contract"), mirrored by
``frontend/src/services/agent/agentClient.ts`` and checked from both sides by
``shared/fixtures/agent/*.json``.

Field names are camelCase on the wire. Every model forbids unknown fields. These checks
only make bad answers fail early (and trigger a retry); the browser re-validates every
operation in its command engine and stays the final authority.
"""

from typing import Annotated, Any, Literal, Self, get_args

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
    # Only when meaningful (the browser leaves defaults out).
    rotation: float | None = None
    opacity: float | None = None
    stroke: Annotated[str, StringConstraints(max_length=30)] | None = None
    stroke_width: float | None = None
    corner_radius: float | None = None
    sides: int | None = None
    points: int | None = None
    font_family: Annotated[str, StringConstraints(max_length=60)] | None = None
    font_size: float | None = None
    font_weight: Annotated[str, StringConstraints(max_length=10)] | None = None
    font_style: Literal["italic"] | None = None
    text_align: Annotated[str, StringConstraints(max_length=10)] | None = None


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


ObjectIds = Annotated[list[ObjectId], Field(min_length=1, max_length=50)]
Axis = Literal["horizontal", "vertical"]
# The fonts bundled with the editor (frontend/src/features/document/fonts.ts).
FontFamily = Literal[
    "Inter Variable",
    "Roboto Variable",
    "Montserrat Variable",
    "Playfair Display Variable",
    "Lora Variable",
    "Oswald Variable",
    "JetBrains Mono Variable",
    "Caveat Variable",
]
Degrees = Annotated[float, Field(ge=-36_000, le=36_000)]


class Empty(ContractModel):
    """Operations without parameters."""


# Styling --------------------------------------------------------------------------------


class ChangeFillParams(ContractModel):
    object_ids: ObjectIds
    fill: HexColor


class ChangeFill(ContractModel):
    operation: Literal["object.change_fill"]
    parameters: ChangeFillParams


class ChangeStrokeParams(ContractModel):
    object_ids: ObjectIds
    # null removes the border.
    stroke: HexColor | None = Field(default=None)
    stroke_width: Annotated[float, Field(ge=0, le=1000)] | None = None
    stroke_style: Literal["solid", "dashed", "dotted"] | None = None

    @model_validator(mode="after")
    def something_to_change(self) -> Self:
        if not ({"stroke", "stroke_width", "stroke_style"} & self.model_fields_set):
            raise ValueError("give stroke, strokeWidth or strokeStyle")
        return self

    def to_params(self) -> dict[str, Any]:
        # `stroke: null` (remove the border) must survive; other nulls are left out.
        params = self.model_dump(by_alias=True, exclude_unset=True, mode="json")
        return {k: v for k, v in params.items() if v is not None or k == "stroke"}


class ChangeStroke(ContractModel):
    operation: Literal["object.change_stroke"]
    parameters: ChangeStrokeParams

    def to_wire(self) -> dict[str, Any]:
        return {"operation": self.operation, "parameters": self.parameters.to_params()}


class ChangeOpacityParams(ContractModel):
    object_ids: ObjectIds
    opacity: Opacity


class ChangeOpacity(ContractModel):
    operation: Literal["object.change_opacity"]
    parameters: ChangeOpacityParams


class ChangeCornerRadiusParams(ContractModel):
    object_ids: ObjectIds
    corner_radius: Annotated[float, Field(ge=0, le=5000)]


class ChangeCornerRadius(ContractModel):
    operation: Literal["object.change_corner_radius"]
    parameters: ChangeCornerRadiusParams


class ShapeUpdateParams(ContractModel):
    object_ids: ObjectIds
    sides: Annotated[int, Field(ge=3, le=12)] | None = None
    points: Annotated[int, Field(ge=3, le=12)] | None = None
    inner_radius: Annotated[float, Field(ge=0.1, le=0.9)] | None = None

    @model_validator(mode="after")
    def something_to_change(self) -> Self:
        if self.sides is None and self.points is None and self.inner_radius is None:
            raise ValueError("give sides, points or innerRadius")
        return self


class ShapeUpdate(ContractModel):
    operation: Literal["shape.update"]
    parameters: ShapeUpdateParams


# Transform ------------------------------------------------------------------------------


class MoveParams(ContractModel):
    object_ids: ObjectIds
    dx: Annotated[float, Field(ge=-10_000, le=10_000)]
    dy: Annotated[float, Field(ge=-10_000, le=10_000)]


class Move(ContractModel):
    operation: Literal["object.move"]
    parameters: MoveParams


class RotateToParams(ContractModel):
    object_id: ObjectId
    rotation: Degrees


class RotateTo(ContractModel):
    operation: Literal["object.rotate"]
    parameters: RotateToParams


class RotateByParams(ContractModel):
    object_ids: ObjectIds
    angle: Degrees


class RotateBy(ContractModel):
    operation: Literal["selection.rotate"]
    parameters: RotateByParams


class ResizeParams(ContractModel):
    """A target size; the engine keeps the centre (no x/y from voice)."""

    object_id: ObjectId
    width: Dimension | None = None
    height: Dimension | None = None

    @model_validator(mode="after")
    def a_size(self) -> Self:
        if self.width is None and self.height is None:
            raise ValueError("give width or height")
        return self


class Resize(ContractModel):
    operation: Literal["object.resize"]
    parameters: ResizeParams


class ScaleParams(ContractModel):
    """A factor about the targets' centre (no origin from voice)."""

    object_ids: ObjectIds
    sx: Annotated[float, Field(ge=0.001, le=1000)]
    sy: Annotated[float, Field(ge=0.001, le=1000)] | None = None


class Scale(ContractModel):
    operation: Literal["selection.scale"]
    parameters: ScaleParams


class FlipParams(ContractModel):
    object_ids: ObjectIds
    axis: Axis


class FlipOne(ContractModel):
    operation: Literal["object.flip"]
    parameters: FlipParams


class FlipMany(ContractModel):
    operation: Literal["selection.flip"]
    parameters: FlipParams


# Text -----------------------------------------------------------------------------------


class TextUpdateParams(ContractModel):
    object_id: ObjectId
    text: Annotated[str, StringConstraints(min_length=1, max_length=5000)]


class TextUpdate(ContractModel):
    operation: Literal["text.update"]
    parameters: TextUpdateParams


class TextFormatParams(ContractModel):
    object_ids: ObjectIds
    font_family: FontFamily | None = None
    font_size: Annotated[float, Field(ge=1, le=1000)] | None = None
    font_weight: FontWeight | None = None
    font_style: Literal["normal", "italic"] | None = None
    underline: bool | None = None
    linethrough: bool | None = None
    text_align: Literal["left", "center", "right", "justify"] | None = None
    line_height: Annotated[float, Field(ge=0.5, le=5)] | None = None
    letter_spacing: Annotated[float, Field(ge=-100, le=1000)] | None = None

    @model_validator(mode="after")
    def something_to_change(self) -> Self:
        if not (self.model_fields_set - {"object_ids"}):
            raise ValueError("give at least one formatting field")
        return self


class TextFormat(ContractModel):
    operation: Literal["text.change_format"]
    parameters: TextFormatParams


# Delete and names -----------------------------------------------------------------------


class ObjectIdsParams(ContractModel):
    object_ids: ObjectIds


class Delete(ContractModel):
    operation: Literal["object.delete"]
    parameters: ObjectIdsParams


class RenameObjectParams(ContractModel):
    object_id: ObjectId
    name: Annotated[str, StringConstraints(max_length=100)]


class RenameObject(ContractModel):
    operation: Literal["object.rename"]
    parameters: RenameObjectParams


# Arrange --------------------------------------------------------------------------------


class BringToFront(ContractModel):
    operation: Literal["layer.bring_to_front"]
    parameters: ObjectIdsParams


class SendToBack(ContractModel):
    operation: Literal["layer.send_to_back"]
    parameters: ObjectIdsParams


class MoveForward(ContractModel):
    operation: Literal["layer.move_forward"]
    parameters: ObjectIdsParams


class MoveBackward(ContractModel):
    operation: Literal["layer.move_backward"]
    parameters: ObjectIdsParams


class AlignParams(ContractModel):
    object_ids: ObjectIds
    align: Literal["left", "center", "right", "top", "middle", "bottom"]


class Align(ContractModel):
    operation: Literal["layout.align"]
    parameters: AlignParams


class DistributeParams(ContractModel):
    object_ids: Annotated[list[ObjectId], Field(min_length=3, max_length=50)]
    axis: Axis


class Distribute(ContractModel):
    operation: Literal["layout.distribute"]
    parameters: DistributeParams


Spacing = Annotated[float, Field(ge=0, le=10_000)]


class RelativeTo(ContractModel):
    object_id: ObjectId
    side: Literal["above", "below", "left_of", "right_of"]
    gap: Spacing | None = None
    align: Literal["start", "center", "end"] | None = None


class PositionParams(ContractModel):
    """A place on the page or next to another object; the editor computes the move."""

    object_ids: ObjectIds
    anchor: (
        Literal[
            "left",
            "right",
            "top",
            "bottom",
            "center",
            "center_x",
            "center_y",
            "top_left",
            "top_right",
            "bottom_left",
            "bottom_right",
        ]
        | None
    ) = None
    relative_to: RelativeTo | None = None
    margin: Spacing | None = None

    @model_validator(mode="after")
    def one_place(self) -> Self:
        if (self.anchor is None) == (self.relative_to is None):
            raise ValueError("give exactly one of anchor or relativeTo")
        if self.margin is not None and self.anchor is None:
            raise ValueError("margin only goes with an anchor")
        return self


class Position(ContractModel):
    operation: Literal["layout.position"]
    parameters: PositionParams


class GroupParams(ContractModel):
    object_ids: Annotated[list[ObjectId], Field(min_length=2, max_length=50)]


class GroupCreate(ContractModel):
    operation: Literal["group.create"]
    parameters: GroupParams


class Ungroup(ContractModel):
    operation: Literal["group.ungroup"]
    parameters: ObjectIdsParams


# Page -----------------------------------------------------------------------------------


class DocumentResizeParams(ContractModel):
    width: Annotated[int, Field(ge=16, le=10_000)]
    height: Annotated[int, Field(ge=16, le=10_000)]
    scale_content: bool | None = None


class DocumentResize(ContractModel):
    operation: Literal["document.resize"]
    parameters: DocumentResizeParams


class DocumentRenameParams(ContractModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class DocumentRename(ContractModel):
    operation: Literal["document.rename"]
    parameters: DocumentRenameParams


# History (voice intents: the browser runs its own undo/redo) -----------------------------


class Undo(ContractModel):
    operation: Literal["history.undo"]
    parameters: Empty = Field(default_factory=Empty)


class Redo(ContractModel):
    operation: Literal["history.redo"]
    parameters: Empty = Field(default_factory=Empty)


OperationModel = (
    ShapeCreate
    | TextCreate
    | SetBackground
    | ChangeFill
    | ChangeStroke
    | ChangeOpacity
    | ChangeCornerRadius
    | ShapeUpdate
    | Move
    | RotateTo
    | RotateBy
    | Resize
    | Scale
    | FlipOne
    | FlipMany
    | TextUpdate
    | TextFormat
    | Delete
    | RenameObject
    | BringToFront
    | SendToBack
    | MoveForward
    | MoveBackward
    | Align
    | Distribute
    | Position
    | GroupCreate
    | Ungroup
    | DocumentResize
    | DocumentRename
    | Undo
    | Redo
)

VoiceOperation = Annotated[OperationModel, Field(discriminator="operation")]

# Mirrors AI_OPERATION_ALLOWLIST (frontend/src/features/commands/permissions.ts) plus the
# two history intents, which the browser maps to its own undo/redo.
ALLOWED_OPERATIONS: tuple[str, ...] = tuple(
    get_args(model.model_fields["operation"].annotation)[0] for model in get_args(OperationModel)
)


def target_ids(operation: OperationModel) -> list[str]:
    """The objects an operation refers to (none for creations and page changes): IDs from
    the context, or placeholders "$k" for the object created by operation k."""
    params = operation.parameters
    found: list[str] = []
    ids = getattr(params, "object_ids", None)
    if ids is not None:
        found.extend(ids)
    single = getattr(params, "object_id", None)
    if single is not None:
        found.append(single)
    relative = getattr(params, "relative_to", None)
    if relative is not None:
        found.append(relative.object_id)
    return found


MAX_OPERATIONS = 5
CREATE_OPERATIONS = ("shape.create", "text.create")
HISTORY_OPERATIONS = ("history.undo", "history.redo")


# --- Response --------------------------------------------------------------------------


class ReadyResponse(ContractModel):
    status: Literal["ready"]
    # Several operations run as one atomic step in the browser (V-6).
    operations: Annotated[list[VoiceOperation], Field(min_length=1, max_length=MAX_OPERATIONS)]
    message: Annotated[str, StringConstraints(max_length=200)] | None = None

    @model_validator(mode="after")
    def history_alone(self) -> Self:
        if len(self.operations) > 1 and any(
            op.operation in HISTORY_OPERATIONS for op in self.operations
        ):
            raise ValueError("undo/redo must be the only operation")
        return self

    def to_wire(self) -> dict[str, Any]:
        # Each operation serializes itself (a border removal keeps its `stroke: null`).
        wire: dict[str, Any] = {
            "status": self.status,
            "operations": [op.to_wire() for op in self.operations],
        }
        if self.message is not None:
            wire["message"] = self.message
        return wire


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
