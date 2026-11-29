import { beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../../document/createDocument";
import { lineEndpoints } from "../../document/shapeGeometry";
import { findLeaf, flattenLeaves, objectBounds } from "../../document/tree";
import { createInitialEditorState, useEditorStore } from "../../../store/editorStore";
import type { CanvasDocument, LineObject, PathObject, RectangleObject, TextObject } from "../../../types/document";
import { dispatchCommand, loadDocument, redo, undo } from "../dispatch";
import { executeCommand } from "../engine";
import { publicRegistry } from "../registry";
import type { EngineContext } from "../types";

function makeCtx(): EngineContext {
  let next = 0;
  return { createId: () => `obj-${++next}`, now: () => "2026-01-01T00:00:00.000Z" };
}
const meta = { operationId: "op-1", origin: "ui" as const };
const run = (document: CanvasDocument, operation: string, parameters: unknown, ctx = makeCtx()) =>
  executeCommand(document, operation, parameters, publicRegistry, meta, ctx);

/** 1080 × 1080: rectangle obj-1 (locked, rotated), line obj-2, text obj-3, group obj-5 of obj-4 + a drawing. */
function scene(): CanvasDocument {
  const ctx = makeCtx();
  let doc = run(createEmptyDocument(), "shape.create", { shape: "rectangle", x: 100, y: 200, width: 300, height: 100, cornerRadius: 20, rotation: 30, strokeWidth: 4, stroke: "#000000" }, ctx).document;
  doc = run(doc, "object.set_locked", { objectIds: ["obj-1"], locked: true }, ctx).document;
  doc = run(doc, "shape.create", { shape: "line", x1: 0, y1: 540, x2: 1080, y2: 540, strokeWidth: 10 }, ctx).document;
  doc = run(doc, "text.create", { text: "Hello", x: 500, y: 600, width: 300, fontSize: 40 }, ctx).document;
  doc = run(doc, "shape.create", { shape: "circle", x: 800, y: 800, width: 100, height: 100 }, ctx).document;
  const drawing: PathObject = { id: "draw", type: "path", x: 900, y: 900, width: 100, height: 50, rotation: 0, opacity: 1, visible: true, locked: false, fill: "transparent", stroke: "#111111", strokeWidth: 8, vertices: [[0, 0], [1, 1]] };
  doc = { ...doc, objects: [...doc.objects, drawing] };
  doc = run(doc, "group.create", { objectIds: ["obj-4", "draw"] }, ctx).document;
  return doc;
}

const resize = (doc: CanvasDocument, parameters: Record<string, unknown>) => run(doc, "document.resize", parameters);

describe("document.resize", () => {
  it("scale off: objects keep their size and shift by half the size change (locked and grouped ones too)", () => {
    const doc = scene();
    const out = resize(doc, { width: 1080, height: 1920 });
    expect(out.result).toMatchObject({ status: "success", message: "Resized the page to 1080 × 1920 px." });
    expect([out.document.width, out.document.height]).toEqual([1080, 1920]);
    const before = flattenLeaves(doc);
    const after = flattenLeaves(out.document);
    expect(after.map((o) => o.id)).toEqual(before.map((o) => o.id));
    after.forEach((o, i) => expect(o).toEqual({ ...before[i], y: before[i].y + 420 }));
    expect(out.document.objects.map((o) => o.type)).toEqual(doc.objects.map((o) => o.type));
  });

  it("scale on: everything scales by min(W'/W, H'/H) and is centered; fonts, strokes, corners and line thickness too", () => {
    const doc = scene();
    const out = resize(doc, { width: 794, height: 1123, scaleContent: true });
    const s = 794 / 1080;
    const dy = (1123 - 1080 * s) / 2;
    const rect = findLeaf(out.document, "obj-1") as RectangleObject;
    const old = findLeaf(doc, "obj-1") as RectangleObject;
    expect(rect.width).toBeCloseTo(300 * s, 1);
    expect(rect.x + rect.width / 2).toBeCloseTo((old.x + old.width / 2) * s, 1);
    expect(rect.y + rect.height / 2).toBeCloseTo((old.y + old.height / 2) * s + dy, 1);
    expect([rect.rotation, rect.locked]).toEqual([30, true]);
    expect(rect.cornerRadius).toBeCloseTo(20 * s, 1);
    expect(rect.strokeWidth).toBeCloseTo(4 * s, 1);

    const line = findLeaf(out.document, "obj-2") as LineObject;
    const ends = lineEndpoints(line);
    expect([ends.x1, ends.x2]).toEqual([0, 794]);
    expect(ends.y1).toBeCloseTo(540 * s + dy, 1);
    expect(line.height).toBeCloseTo(10 * s, 1);

    const text = findLeaf(out.document, "obj-3") as TextObject;
    expect(text.fontSize).toBeCloseTo(40 * s, 1);
    expect(text.width).toBeCloseTo(300 * s, 1);

    const drawing = findLeaf(out.document, "draw") as PathObject;
    expect([drawing.width, drawing.strokeWidth]).toEqual([expect.closeTo(100 * s, 1), expect.closeTo(8 * s, 1)]);
    expect(drawing.vertices).toEqual([[0, 0], [1, 1]]);

    // The content's bounds keep their place relative to the page.
    const group = out.document.objects.find((o) => o.type === "group")!;
    const oldGroup = doc.objects.find((o) => o.type === "group")!;
    expect(objectBounds(group).left).toBeCloseTo(objectBounds(oldGroup).left * s, 0);
  });

  it("widening with scale on centers horizontally", () => {
    const doc = { ...createEmptyDocument(), objects: [] };
    const withRect = run(doc, "shape.create", { shape: "rectangle", x: 0, y: 0, width: 1080, height: 1080 }).document;
    const out = resize(withRect, { width: 1920, height: 1080, scaleContent: true });
    expect(flattenLeaves(out.document)[0]).toMatchObject({ x: 420, y: 0, width: 1080, height: 1080 });
  });

  it("rejects bad sizes in plain words; the same size is skipped", () => {
    const doc = scene();
    expect(resize(doc, { width: 1080 }).result.message).toBe("Tell me the page's height.");
    expect(resize(doc, { width: 15, height: 100 }).result.message).toBe("The page's width must be at least 16 px.");
    expect(resize(doc, { width: 100, height: 10001 }).result.message).toBe("The page's height can't be more than 10000 px.");
    expect(resize(doc, { width: 100.5, height: 100 }).result.message).toBe("The page's width must be a whole number of pixels.");
    expect(resize(doc, { width: "big", height: 100 }).result.message).toBe("The page's width must be a number.");
    expect(resize(doc, { width: 100, height: 100, scaleContent: "yes" }).result.status).toBe("rejected");
    const same = resize(doc, { width: 1080, height: 1080, scaleContent: true });
    expect([same.result.status, same.document]).toEqual(["skipped", doc]);
  });
});

describe("document.resize through the dispatcher", () => {
  beforeEach(() => useEditorStore.setState(createInitialEditorState(), true));

  it("is one undo step; undo and redo restore the document exactly", () => {
    loadDocument(scene(), { saved: false });
    const before = useEditorStore.getState().document;
    dispatchCommand({ command: { operation: "document.resize", parameters: { width: 1123, height: 794, scaleContent: true } }, origin: "ui" });
    const resized = useEditorStore.getState().document;
    expect(useEditorStore.getState().history.past).toHaveLength(1);
    undo();
    expect(useEditorStore.getState().document).toEqual(before);
    redo();
    expect(useEditorStore.getState().document).toEqual(resized);
  });
});
