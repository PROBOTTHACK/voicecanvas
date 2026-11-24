import { beforeEach, describe, expect, it } from "vitest";
import { createInitialEditorState, useEditorStore } from "../../store/editorStore";
import type { TextObject } from "../../types/document";
import { dispatchCommand } from "./dispatch";
import {
  boldToggle,
  FONT_SIZE_STEPS,
  italicToggle,
  sharedValue,
  steppedFontSize,
  strikethroughToggle,
  toggleSelectedTextFormat,
  underlineToggle,
} from "./textFormatActions";

const text = (extra: Partial<TextObject> = {}): TextObject => ({
  id: "t",
  type: "text",
  x: 0,
  y: 0,
  width: 100,
  height: 20,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  fill: "#000000",
  text: "Hi",
  fontFamily: "Inter Variable",
  fontSize: 16,
  fontWeight: "400",
  ...extra,
});

describe("steppedFontSize", () => {
  it("steps to the next preset up or down", () => {
    expect(steppedFontSize(16, 1)).toBe(18);
    expect(steppedFontSize(16, -1)).toBe(14);
    expect(steppedFontSize(64, 1)).toBe(72);
  });

  it("snaps sizes between presets to the neighbouring preset", () => {
    expect(steppedFontSize(17, 1)).toBe(18);
    expect(steppedFontSize(17, -1)).toBe(16);
  });

  it("clamps at the ends of the range", () => {
    expect(steppedFontSize(8, -1)).toBe(1);
    expect(steppedFontSize(2, -1)).toBe(1);
    expect(steppedFontSize(1000, 1)).toBe(1000);
    expect(FONT_SIZE_STEPS.at(-1)).toBe(1000);
  });
});

describe("sharedValue", () => {
  it("returns the common value, or null when values differ or there are none", () => {
    expect(sharedValue([1, 1, 1])).toBe(1);
    expect(sharedValue([1, 2])).toBeNull();
    expect(sharedValue([])).toBeNull();
  });
});

describe("toggles: on for all unless all already have it", () => {
  it("bold (weight >= 600 counts as bold)", () => {
    expect(boldToggle([text({ fontWeight: "400" })])).toEqual({ fontWeight: "700" });
    expect(boldToggle([text({ fontWeight: "700" }), text({ fontWeight: "600" })])).toEqual({ fontWeight: "400" });
    expect(boldToggle([text({ fontWeight: "700" }), text({ fontWeight: "400" })])).toEqual({ fontWeight: "700" });
  });

  it("italic, underline, strikethrough", () => {
    expect(italicToggle([text()])).toEqual({ fontStyle: "italic" });
    expect(italicToggle([text({ fontStyle: "italic" })])).toEqual({ fontStyle: "normal" });
    expect(underlineToggle([text({ underline: true }), text()])).toEqual({ underline: true });
    expect(underlineToggle([text({ underline: true })])).toEqual({ underline: false });
    expect(strikethroughToggle([text()])).toEqual({ linethrough: true });
    expect(strikethroughToggle([text({ linethrough: true })])).toEqual({ linethrough: false });
  });
});

describe("toggleSelectedTextFormat (keyboard shortcuts)", () => {
  beforeEach(() => useEditorStore.setState(createInitialEditorState(), true));
  const create = (operation: "text.create" | "shape.create") =>
    dispatchCommand({
      command: operation === "text.create" ? { operation, parameters: { fontWeight: 400 } } : { operation, parameters: { shape: "rectangle" } },
      origin: "ui",
    }).targetIds[0];

  it("formats only the selected texts, in one entry; shapes are left alone", () => {
    const t1 = create("text.create");
    const r = create("shape.create");
    const t2 = create("text.create");
    useEditorStore.setState({ selectedObjectIds: [t1, r, t2] });
    const past = useEditorStore.getState().history.past.length;
    expect(toggleSelectedTextFormat("bold")).toMatchObject({ status: "success", operation: "text.change_format", targetIds: [t1, t2] });
    expect(useEditorStore.getState().history.past).toHaveLength(past + 1);
    const objects = useEditorStore.getState().document.objects;
    expect(objects.filter((o): o is TextObject => o.type === "text").map((o) => o.fontWeight)).toEqual(["700", "700"]);
    expect(toggleSelectedTextFormat("bold")).toMatchObject({ status: "success" }); // all bold -> regular
    expect(useEditorStore.getState().document.objects.filter((o): o is TextObject => o.type === "text").map((o) => o.fontWeight)).toEqual(["400", "400"]);
  });

  it("does nothing (null) without selected text", () => {
    const r = create("shape.create");
    expect(toggleSelectedTextFormat("italic")).toBeNull();
    useEditorStore.setState({ selectedObjectIds: [r] });
    expect(toggleSelectedTextFormat("underline")).toBeNull();
  });
});
