import { describe, expect, it } from "vitest";
import { parsePublicCommand } from "./parseCommand";
import { AI_OPERATION_ALLOWLIST, ORIGIN_PERMISSIONS } from "./permissions";
import { PUBLIC_OPERATIONS } from "./registry";

describe("parsePublicCommand", () => {
  it("accepts a well-formed public command", () => {
    expect(parsePublicCommand({ operation: "shape.create", parameters: { shape: "circle" } })).toEqual({
      ok: true,
      operation: "shape.create",
      parameters: { shape: "circle" },
    });
  });

  it("defaults missing parameters to an empty object", () => {
    expect(parsePublicCommand({ operation: "text.create" })).toMatchObject({ ok: true, parameters: {} });
  });

  it.each([
    [null, "The command is malformed."],
    ["shape.create", "The command is malformed."],
    [[], "The command is malformed."],
    [{}, "That action isn't supported."],
    [{ operation: 7 }, "That action isn't supported."],
    [{ operation: "shape.explode" }, "That action isn't supported."],
    [{ operation: "text.sync_layout", parameters: {} }, "That action isn't supported."],
    [{ operation: "__proto__" }, "That action isn't supported."],
    [{ operation: "shape.create", parameters: {}, run: "alert(1)" }, "The command has unexpected fields."],
    [{ operation: "shape.create", parameters: "rectangle" }, "The command's parameters are malformed."],
  ])("rejects %j", (input, message) => {
    expect(parsePublicCommand(input)).toMatchObject({ ok: false, message });
  });
});

describe("registries and permissions", () => {
  it("public registry contains exactly the public operations", () => {
    expect([...PUBLIC_OPERATIONS].sort()).toEqual([
      "asset.delete",
      "document.rename",
      "document.resize",
      "document.set_background",
      "group.create",
      "group.ungroup",
      "icon.create",
      "icon.update",
      "image.create",
      "image.crop",
      "layer.bring_to_front",
      "layer.move_backward",
      "layer.move_forward",
      "layer.move_to",
      "layer.send_to_back",
      "layout.align",
      "layout.distribute",
      "layout.position",
      "line.set_endpoints",
      "object.change_corner_radius",
      "object.change_fill",
      "object.change_opacity",
      "object.change_stroke",
      "object.delete",
      "object.flip",
      "object.move",
      "object.rename",
      "object.resize",
      "object.rotate",
      "object.set_locked",
      "object.set_visible",
      "selection.flip",
      "selection.rotate",
      "selection.scale",
      "shape.create",
      "shape.update",
      "text.change_format",
      "text.create",
      "text.update",
    ]);
  });

  it("keeps the AI allowlist separate from the UI registry, with only what was granted (V-3 to V-5)", () => {
    // Every addition is a deliberate, reviewed change (and needs the backend schema too).
    expect(AI_OPERATION_ALLOWLIST).toEqual([
      // V-3: creating, the page background
      "shape.create",
      "text.create",
      "document.set_background",
      // V-4: recolouring what the user refers to
      "object.change_fill",
      // V-5: style
      "object.change_stroke",
      "object.change_opacity",
      "object.change_corner_radius",
      "shape.update",
      // V-5: transform (sizes and angles computed by the engine)
      "object.move",
      "object.rotate",
      "selection.rotate",
      "object.resize",
      "selection.scale",
      "object.flip",
      "selection.flip",
      // V-5: text, delete, names
      "text.update",
      "text.change_format",
      "object.delete",
      "object.rename",
      // V-5: arrange
      "layer.bring_to_front",
      "layer.send_to_back",
      "layer.move_forward",
      "layer.move_backward",
      "layout.align",
      "layout.distribute",
      // V-6: positions ("top-right corner", "30 px below the heading"), computed by the engine
      "layout.position",
      "group.create",
      "group.ungroup",
      // V-5: the page
      "document.resize",
      "document.rename",
    ]);
    for (const never of ["object.set_locked", "object.set_visible", "image.create", "image.crop", "icon.create", "icon.update", "asset.delete", "line.set_endpoints", "layer.move_to"]) {
      expect(AI_OPERATION_ALLOWLIST).not.toContain(never);
    }
    expect(AI_OPERATION_ALLOWLIST.every((operation) => PUBLIC_OPERATIONS.includes(operation))).toBe(true);
    expect(ORIGIN_PERMISSIONS.voice).toBe(AI_OPERATION_ALLOWLIST);
    expect(ORIGIN_PERMISSIONS.ui).toEqual(PUBLIC_OPERATIONS);
  });

  it("the canvas may only send what its gestures and text editing produce", () => {
    expect(ORIGIN_PERMISSIONS.canvas).toEqual([
      "object.move",
      "object.resize",
      "object.rotate",
      "line.set_endpoints",
      "selection.scale",
      "selection.rotate",
      "text.update",
      "object.delete",
      "image.crop",
    ]);
  });
});
