"""Writes shared/fixtures/agent/*.json: the agent contract examples.

Each file is {name, request, response}. The backend's pytest validates them with the
Pydantic models (and checks every object ID exists in the context); the frontend's Vitest
rebuilds each scene from its context, checks buildEditorContext reproduces it exactly, and
runs every "ready" operation through the real engine as voice.

Run from the repo root after changing the contract:  python shared/fixtures/generate_agent_fixtures.py
"""

import json
from pathlib import Path
from typing import Any

OUT = Path(__file__).parent / "agent"
CANVAS = {"width": 1080, "height": 1080, "background": "#FFFFFF"}
JSON = dict[str, Any]


def ctx(objects: list[JSON] = (), selected: list[str] = (), last: str | None = None) -> JSON:  # type: ignore[assignment]
    selected = list(selected)
    pronoun = selected if selected else ([last] if last else [])
    objs = []
    for o in objects:
        o = dict(o)
        if o["id"] in selected:
            # Same key order as the browser builds it: flags before details.
            details = {k: o.pop(k) for k in list(o) if k not in ("id", "type", "label", "x", "y", "width", "height", "color", "locked")}
            o["selected"] = True
            o.update(details)
        objs.append(o)
    return {
        "canvas": CANVAS,
        "selectedObjectIds": selected,
        "enteredGroupId": None,
        "lastCreatedObjectId": last,
        "pronounTargets": pronoun,
        "objects": objs,
    }


def obj(id: str, type: str, label: str, color: str, x: int, y: int, w: int, h: int, **details: Any) -> JSON:
    return {"id": id, "type": type, "label": label, "x": x, "y": y, "width": w, "height": h, "color": color, **details}


def ready(operation: str, parameters: JSON | None = None) -> JSON:
    op: JSON = {"operation": operation, "parameters": parameters if parameters is not None else {}}
    return {"status": "ready", "operations": [op]}


def unsupported(message: str) -> JSON:
    return {"status": "unsupported", "message": message}


FIXTURES: list[tuple[str, str, JSON, JSON, list[JSON] | None]] = []


def add(name: str, transcript: str, context: JSON, response: JSON, conversation: list[JSON] | None = None) -> None:
    FIXTURES.append((name, transcript, context, response, conversation))


EMPTY = ctx()
RECT = obj("rect-1", "rectangle", "Rectangle", "#6366F1", 100, 100, 300, 200)
CIRCLE = obj("circle-1", "circle", "Circle", "#22C55E", 500, 500, 200, 200)
HEADING = obj("text-1", "text", "Summer Sale", "#111111", 240, 800, 600, 77, fontFamily="Inter Variable", fontSize=64, fontWeight="700")
STAR = obj("star-1", "star", "Star", "#F59E0B", 400, 100, 220, 220, points=5)
CIRCLES = [
    obj("circle-a", "circle", "Circle", "#22C55E", 100, 440, 200, 200),
    obj("circle-b", "circle", "Circle", "#22C55E", 440, 440, 200, 200),
    obj("circle-c", "circle", "Circle", "#22C55E", 780, 440, 200, 200),
]
SCENE = [RECT, CIRCLE, HEADING]
SELECTED = ctx(SCENE, selected=["rect-1"])

# --- V-3: creating, background ---------------------------------------------------------
add("red-rectangle", "Create a red rectangle with width 350 and height 400 pixels", EMPTY,
    ready("shape.create", {"shape": "rectangle", "width": 350, "height": 400, "fill": "#FF0000"}))
add("circle-diameter", "Add a blue circle with a diameter of 200 pixels", EMPTY,
    ready("shape.create", {"shape": "circle", "width": 200, "height": 200, "fill": "#0000FF"}))
add("star-points", "Add a yellow star with 6 points", EMPTY,
    ready("shape.create", {"shape": "star", "points": 6, "fill": "#FFFF00"}))
add("heading", "Add a heading that says Summer Sale", EMPTY,
    ready("text.create", {"text": "Summer Sale", "fontSize": 64, "fontWeight": "700"}))
add("background", "Make the background black", EMPTY, ready("document.set_background", {"color": "#000000"}))
add("unsupported", "Make it look more professional", EMPTY,
    unsupported("I can't do that yet. I can create shapes and text, or change the background."))
add("clarification", "Add a shape", EMPTY, {
    "status": "clarification_required",
    "clarificationQuestion": "Which shape: rectangle, circle or star?",
    "options": [{"id": "rectangle", "label": "Rectangle"}, {"id": "circle", "label": "Circle"}, {"id": "star", "label": "Star"}],
})

# --- V-4: references and clarification ---------------------------------------------------
add("make-it-blue-selected", "Make it blue", ctx(SCENE, selected=["circle-1"], last="text-1"),
    ready("object.change_fill", {"objectIds": ["circle-1"], "fill": "#0000FF"}))
add("make-it-blue-last-created", "Make it blue", ctx([RECT, CIRCLE], last="rect-1"),
    ready("object.change_fill", {"objectIds": ["rect-1"], "fill": "#0000FF"}))
add("heading-to-white", "Change the heading to white", ctx(SCENE),
    ready("object.change_fill", {"objectIds": ["text-1"], "fill": "#FFFFFF"}))
QUESTION = "Which circle do you mean?"
add("which-circle", "Make the circle red", ctx(CIRCLES), {
    "status": "clarification_required",
    "clarificationQuestion": QUESTION,
    "options": [{"id": "circle-a", "label": "Left circle"}, {"id": "circle-b", "label": "Middle circle"}, {"id": "circle-c", "label": "Right circle"}],
})
add("which-circle-answered", "Make the circle red", ctx(CIRCLES),
    ready("object.change_fill", {"objectIds": ["circle-c"], "fill": "#FF0000"}),
    conversation=[{"question": QUESTION, "answer": "Right circle (id circle-c)"}])
add("unknown-reference", "Make the star yellow", ctx(SCENE), unsupported("I couldn't find a star on the page."))

# --- V-5: style ---------------------------------------------------------------------------
add("border", "Give it a 4 pixel black border", SELECTED,
    ready("object.change_stroke", {"objectIds": ["rect-1"], "stroke": "#000000", "strokeWidth": 4}))
BORDERED = obj("rect-1", "rectangle", "Rectangle", "#6366F1", 100, 100, 300, 200, stroke="#000000", strokeWidth=4)
add("remove-border", "Remove the border", ctx([BORDERED], selected=["rect-1"]),
    ready("object.change_stroke", {"objectIds": ["rect-1"], "stroke": None}))
add("opacity", "Make it 50 percent transparent", SELECTED,
    ready("object.change_opacity", {"objectIds": ["rect-1"], "opacity": 0.5}))
add("rounded-corners", "Round the corners by 20 pixels", SELECTED,
    ready("object.change_corner_radius", {"objectIds": ["rect-1"], "cornerRadius": 20}))
add("star-more-points", "Give the star 8 points", ctx([STAR]),
    ready("shape.update", {"objectIds": ["star-1"], "points": 8}))

# --- V-5: transform -----------------------------------------------------------------------
add("move-right", "Move it 50 pixels to the right", SELECTED,
    ready("object.move", {"objectIds": ["rect-1"], "dx": 50, "dy": 0}))
add("rotate-to", "Rotate it to 90 degrees", SELECTED, ready("object.rotate", {"objectId": "rect-1", "rotation": 90}))
add("rotate-by", "Rotate it by 45 degrees", SELECTED, ready("selection.rotate", {"objectIds": ["rect-1"], "angle": 45}))
add("resize-width", "Make it 500 pixels wide", SELECTED, ready("object.resize", {"objectId": "rect-1", "width": 500}))
add("twice-as-big", "Make it twice as big", SELECTED, ready("selection.scale", {"objectIds": ["rect-1"], "sx": 2}))
add("flip", "Flip it horizontally", SELECTED, ready("object.flip", {"objectIds": ["rect-1"], "axis": "horizontal"}))

# --- V-5: text, delete, names ---------------------------------------------------------------
add("change-text", "Change the heading to Big Sale", ctx(SCENE), ready("text.update", {"objectId": "text-1", "text": "Big Sale"}))
add("text-format", "Make the heading Lora, 48 pixels, italic", ctx(SCENE),
    ready("text.change_format", {"objectIds": ["text-1"], "fontFamily": "Lora Variable", "fontSize": 48, "fontStyle": "italic"}))
add("delete-circle", "Delete the circle", ctx(SCENE), ready("object.delete", {"objectIds": ["circle-1"]}))
add("rename-object", "Call it Logo", SELECTED, ready("object.rename", {"objectId": "rect-1", "name": "Logo"}))

# --- V-5: arrange ----------------------------------------------------------------------------
add("bring-to-front", "Bring the rectangle to the front", ctx(SCENE), ready("layer.bring_to_front", {"objectIds": ["rect-1"]}))
add("send-to-back", "Send the heading to the back", ctx(SCENE), ready("layer.send_to_back", {"objectIds": ["text-1"]}))
add("center-horizontally", "Center it horizontally", SELECTED, ready("layout.align", {"objectIds": ["rect-1"], "align": "center"}))
add("space-evenly", "Space the circles evenly",
    ctx([obj("circle-a", "circle", "Circle", "#22C55E", 100, 440, 200, 200),
         obj("circle-b", "circle", "Circle", "#22C55E", 300, 440, 200, 200),
         obj("circle-c", "circle", "Circle", "#22C55E", 780, 440, 200, 200)]),
    ready("layout.distribute", {"objectIds": ["circle-a", "circle-b", "circle-c"], "axis": "horizontal"}))
add("group-them", "Group them", ctx(SCENE, selected=["rect-1", "circle-1"]),
    ready("group.create", {"objectIds": ["rect-1", "circle-1"]}))

# --- V-6: positions and several steps ---------------------------------------------------------
add("top-right-corner", "Move it to the top-right corner", SELECTED,
    ready("layout.position", {"objectIds": ["rect-1"], "anchor": "top_right"}))
add("center-it", "Center it", SELECTED, ready("layout.position", {"objectIds": ["rect-1"], "anchor": "center"}))
add("below-the-heading", "Put it 30 pixels below the heading", SELECTED,
    ready("layout.position", {"objectIds": ["rect-1"], "relativeTo": {"objectId": "text-1", "side": "below", "gap": 30}}))
add("create-and-place", "Add a red circle and put it in the top-left corner", ctx(SCENE), {
    "status": "ready",
    "operations": [
        {"operation": "shape.create", "parameters": {"shape": "circle", "fill": "#FF0000"}},
        {"operation": "layout.position", "parameters": {"objectIds": ["$1"], "anchor": "top_left"}},
    ],
})
add("recolor-and-front", "Make the heading white and bring it to the front", ctx(SCENE), {
    "status": "ready",
    "operations": [
        {"operation": "object.change_fill", "parameters": {"objectIds": ["text-1"], "fill": "#FFFFFF"}},
        {"operation": "layer.bring_to_front", "parameters": {"objectIds": ["text-1"]}},
    ],
})
add("too-many", "Add six circles in different colours", EMPTY,
    unsupported("That's too many changes at once (up to 5). Try fewer at a time."))

# --- V-5: page and history -------------------------------------------------------------------
add("instagram-story", "Make it an Instagram story", ctx(SCENE), ready("document.resize", {"width": 1080, "height": 1920}))
add("rename-design", "Call the design Summer Sale", ctx(SCENE), ready("document.rename", {"name": "Summer Sale"}))
add("undo", "Undo that", ctx(SCENE), ready("history.undo"))
add("redo", "Redo", ctx(SCENE), ready("history.redo"))


def main() -> None:
    OUT.mkdir(exist_ok=True)
    for old in OUT.glob("*.json"):
        old.unlink()
    for name, transcript, context, response, conversation in FIXTURES:
        request: JSON = {"transcript": transcript, "context": context}
        if conversation:
            request["conversation"] = conversation
        with open(OUT / f"{name}.json", "w", encoding="utf-8", newline="\n") as f:
            json.dump({"name": name, "request": request, "response": response}, f, indent=2)
            f.write("\n")
    print(f"wrote {len(FIXTURES)} fixtures to {OUT}")


if __name__ == "__main__":
    main()
