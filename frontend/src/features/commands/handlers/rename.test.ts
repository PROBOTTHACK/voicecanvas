import { beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../../document/createDocument";
import { objectLabel, objectTitle } from "../../document/objectLabel";
import { findObject, replaceObject } from "../../document/tree";
import { createInitialEditorState, useEditorStore } from "../../../store/editorStore";
import type { CanvasDocument, CanvasObject } from "../../../types/document";
import { dispatchCommand, redo, undo } from "../dispatch";
import { executeCommand } from "../engine";
import { publicRegistry } from "../registry";
import type { EngineContext } from "../types";

function makeCtx(start = 0): EngineContext {
  let next = start;
  return { createId: () => `obj-${++next}`, now: () => "2026-01-01T00:00:00.000Z" };
}
const meta = { operationId: "op-1", origin: "ui" as const };
const run = (document: CanvasDocument, operation: string, parameters: unknown, ctx = makeCtx(100)) =>
  executeCommand(document, operation, parameters, publicRegistry, meta, ctx);

/** obj-1 rectangle, obj-2 text "Hello", grouped into obj-101. */
function scene(): CanvasDocument {
  const ctx = makeCtx();
  let doc = run(createEmptyDocument(), "shape.create", { shape: "rectangle", x: 10, y: 10, width: 100, height: 40 }, ctx).document;
  doc = run(doc, "text.create", { text: "Hello", x: 300, y: 300, width: 200 }, ctx).document;
  return run(doc, "group.create", { objectIds: ["obj-1", "obj-2"] }).document;
}
const get = (doc: CanvasDocument, id: string) => findObject(doc, id)!;

describe("document.rename", () => {
  it("trims, rejects empty or too long names, skips the same name", () => {
    const doc = scene();
    const renamed = run(doc, "document.rename", { name: "  Spring poster  " });
    expect(renamed.result).toMatchObject({ status: "success", message: 'Renamed the project to "Spring poster".' });
    expect(renamed.document.name).toBe("Spring poster");
    expect(renamed.document.objects).toBe(doc.objects);
    expect(run(doc, "document.rename", { name: "   " }).result.message).toBe("The project name can't be empty.");
    expect(run(doc, "document.rename", { name: "x".repeat(101) }).result.message).toBe("A name can be at most 100 characters.");
    expect(run(doc, "document.rename", { name: 5 }).result.status).toBe("rejected");
    expect(run(doc, "document.rename", {}).result.status).toBe("rejected");
    expect(run(renamed.document, "document.rename", { name: "Spring poster" }).result.status).toBe("skipped");
    expect(run(doc, "document.rename", { name: "x".repeat(100) }).result.status).toBe("success");
  });
});

describe("object.rename", () => {
  it("names leaves, nested leaves and groups; only the name changes", () => {
    const doc = scene();
    const leaf = run(doc, "object.rename", { objectId: "obj-1", name: " Logo box " });
    expect(leaf.result).toMatchObject({ status: "success", message: 'Renamed to "Logo box".', targetIds: ["obj-1"] });
    expect(get(leaf.document, "obj-1")).toEqual({ ...get(doc, "obj-1"), name: "Logo box" });
    const group = run(doc, "object.rename", { objectId: "obj-101", name: "Header" });
    expect(get(group.document, "obj-101").name).toBe("Header");
  });

  it("an empty name removes the custom name (automatic label back); same name is a no-op", () => {
    const named = run(scene(), "object.rename", { objectId: "obj-2", name: "Title" }).document;
    const cleared = run(named, "object.rename", { objectId: "obj-2", name: "  " });
    expect(cleared.result.message).toBe("Removed the custom name.");
    expect("name" in get(cleared.document, "obj-2")).toBe(false);
    expect(run(named, "object.rename", { objectId: "obj-2", name: "Title" }).result.status).toBe("skipped");
    expect(run(scene(), "object.rename", { objectId: "obj-2", name: "" }).result.status).toBe("skipped");
  });

  it("works on locked objects; rejects missing, unknown and too long", () => {
    let doc = scene();
    doc = replaceObject(doc, "obj-101", { ...get(doc, "obj-101"), locked: true } as CanvasObject);
    expect(run(doc, "object.rename", { objectId: "obj-1", name: "Still renamable" }).result.status).toBe("success");
    expect(run(doc, "object.rename", { name: "x" }).result.message).toBe("Select an object first.");
    expect(run(doc, "object.rename", { objectId: "nope", name: "x" }).result.status).toBe("rejected");
    expect(run(doc, "object.rename", { objectId: "obj-1", name: "x".repeat(101) }).result.status).toBe("rejected");
  });

  it("labels and titles use the custom name, else the automatic label", () => {
    const doc = scene();
    expect([objectLabel(get(doc, "obj-1")), objectLabel(get(doc, "obj-2")), objectLabel(get(doc, "obj-101"))]).toEqual(["Rectangle", "Hello", "Group"]);
    expect(objectTitle(get(doc, "obj-2"))).toBe("Text");
    const named = run(doc, "object.rename", { objectId: "obj-2", name: "Title" }).document;
    expect([objectLabel(get(named, "obj-2")), objectTitle(get(named, "obj-2"))]).toEqual(["Title", "Title"]);
  });
});

describe("renaming through the dispatcher", () => {
  beforeEach(() => useEditorStore.setState(createInitialEditorState(), true));

  it("one entry each, undo/redo exact; the canvas may not rename, voice may (V-5)", () => {
    const id = dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle" } }, origin: "ui" }).targetIds[0];
    const start = useEditorStore.getState();
    expect(dispatchCommand({ command: { operation: "document.rename", parameters: { name: "Poster" } }, origin: "ui" }).status).toBe("success");
    expect(dispatchCommand({ command: { operation: "object.rename", parameters: { objectId: id, name: "Box" } }, origin: "ui" }).status).toBe("success");
    const end = useEditorStore.getState();
    expect(end.history.past.length).toBe(start.history.past.length + 2);
    undo();
    undo();
    expect(useEditorStore.getState().document).toBe(start.document);
    redo();
    redo();
    expect(useEditorStore.getState().document).toBe(end.document);
    expect(dispatchCommand({ command: { operation: "object.rename", parameters: { objectId: id, name: "By voice" } }, origin: "voice" }).status).toBe("success");
    for (const origin of ["canvas"] as const) {
      expect(dispatchCommand({ command: { operation: "document.rename", parameters: { name: "X" } }, origin }).status).toBe("rejected");
      expect(dispatchCommand({ command: { operation: "object.rename", parameters: { objectId: id, name: "X" } }, origin }).status).toBe("rejected");
    }
  });
});
