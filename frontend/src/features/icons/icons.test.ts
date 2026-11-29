import { beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../document/createDocument";
import { findLeaf } from "../document/tree";
import { executeCommand } from "../commands/engine";
import { publicRegistry } from "../commands/registry";
import { dispatchCommand, undo } from "../commands/dispatch";
import type { EngineContext } from "../commands/types";
import { parseProject, PROJECT_FORMAT, serializeProject } from "../persistence/projectFile";
import { validateDocument } from "../persistence/validateDocument";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import type { CanvasDocument, IconObject } from "../../types/document";
import { buildCatalog, searchIcons, toIconNodes, type CatalogIcon } from "./iconCatalog";
import { checkIconNodes, iconLabel } from "./iconRules";
import { LUCIDE_CATALOG } from "./lucideCatalog";

function makeCtx(start = 0): EngineContext {
  let next = start;
  return { createId: () => `id-${++next}`, now: () => "2026-01-01T00:00:00.000Z" };
}
const run = (document: CanvasDocument, operation: string, parameters: unknown, ctx = makeCtx(100)) =>
  executeCommand(document, operation, parameters, publicRegistry, { operationId: "op", origin: "ui" }, ctx);
const MINUS = [{ tag: "path", d: "M5 12h14" }];

describe("the Lucide catalog", () => {
  it("every installed icon converts and passes the drawing rules", () => {
    expect(LUCIDE_CATALOG.length).toBeGreaterThan(2000);
    for (const icon of LUCIDE_CATALOG) expect(checkIconNodes(icon.nodes).ok, icon.name).toBe(true);
    expect(new Set(LUCIDE_CATALOG.map((icon) => icon.name)).size).toBe(LUCIDE_CATALOG.length);
  });

  it("converts Lucide's elements (numbers from strings, filled dots, no keys)", () => {
    expect(toIconNodes({ name: "circle-dot", node: [["circle", { cx: "12", cy: "12", r: "1", key: "a" }], ["circle", { cx: "12", cy: "12", r: "10", key: "b" }]] })).toEqual([
      { tag: "circle", cx: 12, cy: 12, r: 1 },
      { tag: "circle", cx: 12, cy: 12, r: 10 },
    ]);
    expect(toIconNodes({ name: "dot", node: [["circle", { cx: "12", cy: "12", r: "1", fill: "currentColor", key: "a" }]] })).toEqual([{ tag: "circle", cx: 12, cy: 12, r: 1, filled: true }]);
    expect(toIconNodes({ name: "x", node: [["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "a" }]] })).toEqual([{ tag: "rect", x: 3, y: 3, width: 18, height: 18, rx: 2 }]);
    expect(toIconNodes({ name: "bad", node: [["image", { href: "x" }]] })).toBeNull();
    expect(toIconNodes({ name: "bad", node: [["path", { d: "M0 0", onclick: "x" }]] })).toBeNull();
    expect(buildCatalog([{ name: "b", node: [["path", { d: "M0 0" }]] }, { name: "a", node: [["path", { d: "M1 1" }]], aliases: ["z"] }]).map((icon) => icon.name)).toEqual(["a", "b"]);
    expect(LUCIDE_CATALOG.find((icon) => icon.name === "star")?.nodes[0].tag).toBe("path");
  });

  it("search: every word must match; exact and prefix matches first; aliases count", () => {
    const catalog: CatalogIcon[] = ["arrow-up", "star-off", "star", "shopping-cart", "alarm-clock-check"].map((name) => ({
      name,
      aliases: name === "alarm-clock-check" ? ["alarm-check"] : [],
      nodes: MINUS as CatalogIcon["nodes"],
    }));
    expect(searchIcons(catalog, "star").map((icon) => icon.name)).toEqual(["star", "star-off"]);
    expect(searchIcons(catalog, "Shopping Cart").map((icon) => icon.name)).toEqual(["shopping-cart"]);
    expect(searchIcons(catalog, "alarm-check").map((icon) => icon.name)).toEqual(["alarm-clock-check"]);
    expect(searchIcons(catalog, "   ")).toHaveLength(5);
    expect(searchIcons(catalog, "unicornzzz")).toEqual([]);
    expect(searchIcons(LUCIDE_CATALOG, "star")[0].name).toBe("star");
  });
});

describe("icon rules", () => {
  it.each([
    [[], false],
    [[{ tag: "path", d: "M5 12h14" }], true],
    [[{ tag: "path", d: "M5 12h14<script>" }], false],
    [[{ tag: "path", d: "M5 12", extra: 1 }], false],
    [[{ tag: "image", href: "x" }], false],
    [[{ tag: "circle", cx: 12, cy: 12, r: -1 }], false],
    [[{ tag: "circle", cx: 12, cy: 12, r: 3, filled: true }], true],
    [[{ tag: "circle", cx: 12, cy: 12, r: 3, filled: false }], false],
    [[{ tag: "rect", x: 3, y: 3, width: 18 }], false],
    [[{ tag: "line", x1: 0, y1: 0, x2: 500, y2: 0 }], false],
    [[{ tag: "polygon", points: "1,2 3,4 5,6" }], true],
    [Array.from({ length: 61 }, () => ({ tag: "path", d: "M0 0" })), false],
  ])("checkIconNodes(%j) ok = %s", (nodes, ok) => {
    expect(checkIconNodes(nodes).ok).toBe(ok);
  });

  it("labels", () => {
    expect(iconLabel("shopping-cart")).toBe("Shopping cart");
    expect(iconLabel("")).toBe("Icon");
  });
});

describe("icon.create / icon.update", () => {
  it("adds a 20%-of-page square, centered, named after the icon; or around a center", () => {
    const outcome = run(createEmptyDocument(), "icon.create", { icon: "minus", nodes: MINUS });
    expect(outcome.result).toMatchObject({ status: "success", message: "Added the icon." });
    expect(outcome.document.objects[0]).toMatchObject({ type: "icon", icon: "minus", name: "Minus", x: 432, y: 432, width: 216, height: 216, color: "#111111", lineWeight: 2, fill: "transparent" });
    const at = run(createEmptyDocument(), "icon.create", { icon: "minus", nodes: MINUS, cx: 100, cy: 200, size: 50, color: "#f00" });
    expect(at.document.objects[0]).toMatchObject({ x: 75, y: 175, width: 50, height: 50, color: "#FF0000" });
  });

  it.each([
    [{ nodes: MINUS }, "Choose an icon to add."],
    [{ icon: "minus", nodes: [{ tag: "script" }] }, "That icon's drawing isn't valid."],
    [{ icon: "minus", nodes: MINUS, x: 1, cx: 1 }, "Give the icon's top-left or its center, not both."],
    [{ icon: "minus", nodes: MINUS, color: "red" }, "The icon color must be a hex color like #FF0000."],
  ])("create rejects %j", (parameters, message) => {
    expect(run(createEmptyDocument(), "icon.create", parameters).result).toMatchObject({ status: "rejected", message });
  });

  it("update: color and line weight, groups expand to their icons, locked icons too, no-ops skipped", () => {
    let doc = run(createEmptyDocument(), "icon.create", { icon: "minus", nodes: MINUS }).document;
    const icon = doc.objects[0].id;
    doc = run(doc, "shape.create", { shape: "rectangle" }, makeCtx(200)).document;
    const rect = doc.objects[1].id;
    const recolored = run(doc, "icon.update", { objectIds: [icon], color: "#00ff00", lineWeight: 3.333 });
    expect(findLeaf(recolored.document, icon)).toMatchObject({ color: "#00FF00", lineWeight: 3.33 });
    expect(run(recolored.document, "icon.update", { objectIds: [icon], color: "#00FF00" }).result.status).toBe("skipped");
    expect(run(doc, "icon.update", { objectIds: [icon], lineWeight: 9 }).result.status).toBe("rejected");
    expect(run(doc, "icon.update", { objectIds: [rect], color: "#000000" }).result.status).toBe("rejected");
    const grouped = run(doc, "group.create", { objectIds: [icon, rect] }, makeCtx(300)).document;
    const locked = run(grouped, "object.set_locked", { objectIds: ["id-301"], locked: true }).document;
    const viaGroup = run(locked, "icon.update", { objectIds: ["id-301"], color: "#0000FF" });
    expect(viaGroup.result.status).toBe("success");
    expect(findLeaf(viaGroup.document, icon)).toMatchObject({ color: "#0000FF" });
    expect(run(doc, "object.change_fill", { objectIds: [icon], fill: "#FF0000" }).result.message).toBe("Icons have no fill; change their color instead.");
  });

  it("save/open round trip; version 2 files open; a broken drawing in a file is refused", () => {
    const doc = run(createEmptyDocument(), "icon.create", { icon: "minus", nodes: MINUS }).document;
    expect(parseProject(serializeProject(doc))).toEqual({ ok: true, value: doc });
    const v2 = JSON.stringify({ format: PROJECT_FORMAT, version: 2, savedAt: "", document: createEmptyDocument() });
    expect(parseProject(v2).ok).toBe(true);
    const broken = JSON.parse(JSON.stringify(doc));
    (broken.objects[0] as IconObject).nodes = [{ tag: "path", d: "javascript:alert(1)" }] as never;
    expect(validateDocument(broken)).toMatchObject({ ok: false, message: expect.stringMatching(/\(icon\) has an invalid nodes/) });
  });
});

describe("icons through the dispatcher", () => {
  beforeEach(() => useEditorStore.setState(createInitialEditorState(), true));
  it("one undo removes an added icon; only the editor UI may add or restyle icons", () => {
    const start = useEditorStore.getState().document;
    expect(dispatchCommand({ command: { operation: "icon.create", parameters: { icon: "minus", nodes: MINUS } }, origin: "ui" }).status).toBe("success");
    undo();
    expect(useEditorStore.getState().document).toBe(start);
    expect(dispatchCommand({ command: { operation: "icon.create", parameters: { icon: "minus", nodes: MINUS } }, origin: "canvas" }).status).toBe("rejected");
  });
});
