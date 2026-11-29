import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyDocument } from "../document/createDocument";
import { visibleLeaves } from "../document/tree";
import { dispatchCommand } from "../commands/dispatch";
import { useProjectMessage } from "../persistence/projectActions";
import { createInitialEditorState, selectSaveStatus, useEditorStore } from "../../store/editorStore";
import type { CanvasDocument, GroupObject, RectangleObject } from "../../types/document";
import { EXPORT_FAILED, exportDesign, exportFileName, exportPixelSize, type ExportRenderer } from "./exportActions";
import { coversText, facesToEmbed, parseUnicodeRange, weightMatches } from "./fontFaces";

const rect = (id: string, visible = true): RectangleObject => ({ id, type: "rectangle", x: 0, y: 0, width: 10, height: 10, rotation: 0, opacity: 1, visible, locked: false, fill: "#000000", cornerRadius: 0 });

describe("visibleLeaves", () => {
  it("render order, without hidden leaves or anything in a hidden group", () => {
    const hiddenGroup: GroupObject = { ...rect("g1"), type: "group", visible: false, children: [rect("c1")] } as unknown as GroupObject;
    const shownGroup: GroupObject = { ...rect("g2"), type: "group", children: [rect("c2"), rect("c3", false)] } as unknown as GroupObject;
    const doc: CanvasDocument = { ...createEmptyDocument(), objects: [rect("a"), rect("b", false), hiddenGroup, shownGroup, rect("z")] };
    expect(visibleLeaves(doc).map((leaf) => leaf.id)).toEqual(["a", "c2", "z"]);
  });
});

describe("export file names and sizes", () => {
  it("after the project, with unsafe characters replaced", () => {
    expect(exportFileName("Spring poster", "png")).toBe("Spring poster.png");
    expect(exportFileName("a/b:c?", "jpeg")).toBe("a b c.jpg");
    expect(exportFileName("   ", "svg")).toBe("Untitled design.svg");
    expect(exportPixelSize({ width: 1080, height: 1350 }, 3)).toEqual({ width: 3240, height: 4050 });
  });
});

describe("fonts embedded in an SVG", () => {
  it("unicode ranges, weights, and only the faces some text uses", () => {
    expect(parseUnicodeRange("U+0000-00FF, U+0131, U+4??")).toEqual([[0, 255], [0x131, 0x131], [0x400, 0x4ff]]);
    expect(weightMatches("100 900", "700")).toBe(true);
    expect(weightMatches("400", "700")).toBe(false);
    expect(weightMatches("", "700")).toBe(true);
    expect(coversText("U+0400-045F", "Hello")).toBe(false);
    expect(coversText("U+0400-045F", "Привет")).toBe(true);
    expect(coversText("U+0000-00FF", "   ")).toBe(false);
    const faces = [
      { family: '"Inter Variable"', style: "normal", weight: "100 900", unicodeRange: "U+0000-00FF" },
      { family: '"Inter Variable"', style: "normal", weight: "100 900", unicodeRange: "U+0400-045F" },
      { family: '"Inter Variable"', style: "italic", weight: "100 900", unicodeRange: "U+0000-00FF" },
      { family: '"Lora Variable"', style: "normal", weight: "400 700", unicodeRange: "U+0000-00FF" },
    ];
    expect(facesToEmbed(faces, [{ family: "Inter Variable", style: "normal", weight: "600", text: "Hi" }])).toEqual([0]);
    expect(facesToEmbed(faces, [{ family: "Inter Variable", style: "italic", weight: "400", text: "Hi" }, { family: "Lora Variable", style: "normal", weight: "400", text: "x" }])).toEqual([2, 3]);
  });
});

describe("exportDesign", () => {
  beforeEach(() => {
    useEditorStore.setState(createInitialEditorState(), true);
    useProjectMessage.setState({ message: null });
  });

  const renderer = (): ExportRenderer & { raster: ReturnType<typeof vi.fn>; svg: ReturnType<typeof vi.fn> } => ({
    raster: vi.fn(async () => new Blob(["png"], { type: "image/png" })),
    svg: vi.fn(async () => "<svg/>"),
  });

  it("renders the current page and saves it under the project's name; no history, save status unchanged", async () => {
    dispatchCommand({ command: { operation: "shape.create", parameters: { shape: "rectangle" } }, origin: "ui" });
    const before = useEditorStore.getState();
    const draw = renderer();
    const save = vi.fn(async () => ({ kind: "saved" as const }));
    expect(await exportDesign({ format: "png", scale: 2, transparent: true }, draw, save)).toEqual({ status: "success" });
    expect(draw.raster).toHaveBeenCalledWith(before.document, { format: "png", scale: 2, transparent: true });
    expect(save).toHaveBeenCalledWith(expect.any(Blob), "Untitled design.png", { description: "PNG image", accept: { "image/png": [".png"] } });
    const after = useEditorStore.getState();
    expect(after.document).toBe(before.document);
    expect(after.history).toBe(before.history);
    expect(selectSaveStatus(after)).toBe(selectSaveStatus(before));
  });

  it("JPG is never transparent; SVG is text; cancelling is not an error; failures are reported", async () => {
    const draw = renderer();
    const save = vi.fn(async () => ({ kind: "saved" as const }));
    await exportDesign({ format: "jpeg", scale: 1, transparent: true }, draw, save);
    expect(draw.raster).toHaveBeenCalledWith(expect.anything(), { format: "jpeg", scale: 1, transparent: false });
    await exportDesign({ format: "svg", scale: 3, transparent: false }, draw, save);
    const [svgBlob, svgName] = save.mock.calls[1] as unknown as [Blob, string];
    expect([svgBlob.type, svgName, await svgBlob.text()]).toEqual(["image/svg+xml", "Untitled design.svg", "<svg/>"]);
    expect(await exportDesign({ format: "png", scale: 1, transparent: false }, draw, async () => ({ kind: "cancelled" }))).toEqual({ status: "cancelled" });
    expect(useProjectMessage.getState().message).toBeNull();
    draw.raster.mockRejectedValueOnce(new Error("boom"));
    expect(await exportDesign({ format: "png", scale: 1, transparent: false }, draw, save)).toEqual({ status: "rejected", message: EXPORT_FAILED });
    expect(useProjectMessage.getState().message).toBe(EXPORT_FAILED);
  });
});
