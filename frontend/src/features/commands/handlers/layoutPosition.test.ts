import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../../document/createDocument";
import { objectBounds } from "../../document/tree";
import type { CanvasDocument } from "../../../types/document";
import { executeCommand } from "../engine";
import { publicRegistry } from "../registry";
import type { EngineContext } from "../types";

function makeCtx(): EngineContext {
  let next = 0;
  return { createId: () => `obj-${++next}`, now: () => "2026-01-01T00:00:00.000Z" };
}
const meta = { operationId: "op-1", origin: "ui" as const };
const run = (document: CanvasDocument, operation: string, parameters: unknown, ctx = makeCtx()) => executeCommand(document, operation, parameters, publicRegistry, meta, ctx);

/** 1080 x 1080 page. obj-1: rectangle 100,100 200x100. obj-2: heading text at 240,800 (600 wide). obj-3: square 500,500 100x100 rotated 45. */
function scene(): CanvasDocument {
  const ctx = makeCtx();
  let doc = createEmptyDocument();
  doc = run(doc, "shape.create", { shape: "rectangle", x: 100, y: 100, width: 200, height: 100 }, ctx).document;
  doc = run(doc, "text.create", { text: "Summer Sale", x: 240, y: 800, width: 600 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "rectangle", x: 500, y: 500, width: 100, height: 100, rotation: 45 }, ctx).document;
  return doc;
}
const boxOf = (doc: CanvasDocument, id: string) => objectBounds(doc.objects.find((o) => o.id === id)!);
const place = (parameters: Record<string, unknown>, doc = scene()) => run(doc, "layout.position", parameters);

describe("layout.position: page anchors", () => {
  it.each([
    ["top_right", { left: 880, top: 0 }],
    ["top_left", { left: 0, top: 0 }],
    ["bottom_left", { left: 0, top: 980 }],
    ["bottom_right", { left: 880, top: 980 }],
    ["center", { left: 440, top: 490 }],
    ["center_x", { left: 440, top: 100 }],
    ["center_y", { left: 100, top: 490 }],
    ["left", { left: 0, top: 100 }],
    ["right", { left: 880, top: 100 }],
    ["top", { left: 100, top: 0 }],
    ["bottom", { left: 100, top: 980 }],
  ])("%s", (anchor, expected) => {
    const outcome = place({ objectIds: ["obj-1"], anchor });
    expect(outcome.result.status).toBe("success");
    expect(boxOf(outcome.document, "obj-1")).toMatchObject(expected);
  });

  it("a margin keeps the box away from the edges", () => {
    expect(boxOf(place({ objectIds: ["obj-1"], anchor: "top_right", margin: 40 }).document, "obj-1")).toMatchObject({ left: 840, top: 40 });
  });

  it("uses the visual (rotated) box: a 45° square touches the corner with its tips", () => {
    const box = boxOf(place({ objectIds: ["obj-3"], anchor: "top_left" }).document, "obj-3");
    expect(box.left).toBeCloseTo(0, 1);
    expect(box.top).toBeCloseTo(0, 1);
  });

  it("several objects move as one, keeping their spacing", () => {
    const doc = place({ objectIds: ["obj-1", "obj-2"], anchor: "top_left" }).document;
    const a = boxOf(doc, "obj-1");
    const b = boxOf(doc, "obj-2");
    expect(Math.min(a.left, b.left)).toBe(0);
    expect(Math.min(a.top, b.top)).toBe(0);
    expect(b.left - a.left).toBe(140);
  });

  it("messages, and already there = skipped", () => {
    const moved = place({ objectIds: ["obj-1"], anchor: "top_right" });
    expect(moved.result.message).toBe("Moved the object to the top right.");
    expect(place({ objectIds: ["obj-1"], anchor: "top_right" }, moved.document).result).toMatchObject({ status: "skipped", message: "It's already at the top right." });
  });
});

describe("layout.position: next to another object", () => {
  it("below the heading with a gap: only the vertical position changes", () => {
    const doc = scene();
    const heading = boxOf(doc, "obj-2");
    const outcome = place({ objectIds: ["obj-1"], relativeTo: { objectId: "obj-2", side: "below", gap: 30 } }, doc);
    expect(outcome.result.message).toBe("Moved the object below Summer Sale.");
    expect(boxOf(outcome.document, "obj-1")).toMatchObject({ left: 100, top: heading.bottom + 30 });
  });

  it.each([
    ["above", { side: "above", gap: 10 }, (r: { top: number }, h: number) => ({ top: r.top - 10 - h })],
    ["right_of", { side: "right_of", gap: 20 }, (r: { right: number }) => ({ left: r.right + 20 })],
    ["left_of", { side: "left_of" }, (r: { left: number }) => ({ right: r.left })],
  ] as const)("%s", (_name, relative, expected) => {
    const doc = scene();
    const ref = boxOf(doc, "obj-2");
    const box = boxOf(place({ objectIds: ["obj-1"], relativeTo: { objectId: "obj-2", ...relative } }, doc).document, "obj-1");
    expect(box).toMatchObject(expected(ref as never, 100));
  });

  it("align lines the other axis up with the reference", () => {
    const doc = scene();
    const ref = boxOf(doc, "obj-2");
    const centered = boxOf(place({ objectIds: ["obj-1"], relativeTo: { objectId: "obj-2", side: "below", align: "center" } }, doc).document, "obj-1");
    expect((centered.left + centered.right) / 2).toBe((ref.left + ref.right) / 2);
    const start = boxOf(place({ objectIds: ["obj-1"], relativeTo: { objectId: "obj-2", side: "above", align: "start" } }, doc).document, "obj-1");
    expect(start.left).toBe(ref.left);
  });
});

describe("layout.position: rejections", () => {
  it.each([
    [{ objectIds: ["obj-1"] }, "Tell me where to put it: a place on the page, or next to another object."],
    [{ objectIds: ["obj-1"], anchor: "top", relativeTo: { objectId: "obj-2", side: "below" } }, "Tell me where to put it: a place on the page, or next to another object."],
    [{ objectIds: ["obj-1"], anchor: "middle" }, undefined],
    [{ objectIds: ["obj-1"], anchor: "top", margin: -5 }, undefined],
    [{ objectIds: ["obj-1"], relativeTo: { objectId: "obj-1", side: "below" } }, "An object can't be placed next to itself."],
    [{ objectIds: ["obj-1"], relativeTo: { objectId: "nope", side: "below" } }, "I couldn't find the object to place it next to."],
    [{ objectIds: ["obj-1"], relativeTo: { objectId: "obj-2", side: "under" } }, undefined],
    [{ objectIds: ["obj-1"], relativeTo: { objectId: "obj-2", side: "below", extra: 1 } }, '"extra" isn\'t a supported setting for this action.'],
    [{ objectIds: ["obj-1"], relativeTo: { objectId: "obj-2", side: "below" }, margin: 10 }, "A margin only applies to a place on the page."],
    [{ objectIds: [], anchor: "top" }, undefined],
  ])("%j", (parameters, message) => {
    const outcome = place(parameters);
    expect(outcome.result.status).toBe("rejected");
    if (message) expect(outcome.result.message).toBe(message);
  });

  it("a locked object can't be positioned", () => {
    const doc = run(scene(), "object.set_locked", { objectIds: ["obj-1"], locked: true }).document;
    expect(place({ objectIds: ["obj-1"], anchor: "top" }, doc).result).toMatchObject({ status: "rejected", message: "That object is locked." });
  });
});
