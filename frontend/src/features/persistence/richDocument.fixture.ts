import { createEmptyDocument } from "../document/createDocument";
import { executeCommand } from "../commands/engine";
import { publicRegistry } from "../commands/registry";
import type { EngineContext } from "../commands/types";
import type { CanvasDocument } from "../../types/document";

/* Test fixture (not shipped): one design using every object type and setting. */

function makeCtx(): EngineContext {
  let next = 0;
  return { createId: () => `obj-${++next}`, now: () => "2026-01-01T00:00:00.000Z" };
}

/** Every object type, a nested group, custom names, flips, strokes and text formatting. */
export function richDocument(): CanvasDocument {
  const ctx = makeCtx();
  let doc = createEmptyDocument();
  const run = (operation: string, parameters: unknown) => {
    const outcome = executeCommand(doc, operation, parameters, publicRegistry, { operationId: `op-${operation}`, origin: "ui" }, ctx);
    if (outcome.result.status !== "success") throw new Error(`${operation}: ${outcome.result.message}`);
    doc = outcome.document;
  };
  run("shape.create", { shape: "rectangle", x: 10, y: 10, width: 100, height: 40, cornerRadius: 8, rotation: 15 }); // obj-1
  run("shape.create", { shape: "circle", x: 200, y: 100, width: 50, height: 80 }); // obj-2
  run("shape.create", { shape: "triangle" }); // obj-3
  run("shape.create", { shape: "polygon", sides: 7 }); // obj-4
  run("shape.create", { shape: "star", points: 6, innerRadius: 0.3 }); // obj-5
  run("shape.create", { shape: "line", x1: 100, y1: 600, x2: 400, y2: 650 }); // obj-6
  run("shape.create", { shape: "path", vertices: [[100, 200], [300, 250], [200, 400]], stroke: "#2563EB", strokeWidth: 3, strokeStyle: "dashed" }); // obj-7
  run("text.create", { text: "Hello\nworld", x: 600, y: 700, width: 300, fontSize: 48 }); // obj-8
  run("text.change_format", { objectIds: ["obj-8"], fontStyle: "italic", underline: true, textAlign: "center", lineHeight: 1.4, letterSpacing: 20 });
  run("object.change_stroke", { objectIds: ["obj-1"], stroke: "#FF0000", strokeWidth: 4, strokeStyle: "dotted" });
  run("object.flip", { objectIds: ["obj-2"], axis: "horizontal" });
  run("object.change_opacity", { objectIds: ["obj-3"], opacity: 0.5 });
  run("object.set_locked", { objectIds: ["obj-4"], locked: true });
  run("object.set_visible", { objectIds: ["obj-5"], visible: false });
  run("group.create", { objectIds: ["obj-1", "obj-2"] }); // obj-9
  run("group.create", { objectIds: ["obj-9", "obj-3"] }); // obj-10
  run("object.rename", { objectId: "obj-10", name: "Header" });
  run("object.rename", { objectId: "obj-6", name: "Divider" });
  run("document.rename", { name: "Spring poster" });
  run("document.set_background", { color: "#FAFAFA" });
  return doc;
}
