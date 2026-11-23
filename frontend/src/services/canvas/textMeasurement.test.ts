import { describe, expect, it } from "vitest";
import { textLayoutKey } from "../../features/document/textLayout";
import type { CanvasObject, TextObject } from "../../types/document";
import { collectTextMeasurements, measurementSignature } from "./textMeasurement";

const text: TextObject = {
  id: "t1",
  type: "text",
  x: 240,
  y: 500,
  width: 600,
  height: 74.24,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  fill: "#111111",
  text: "Add a heading",
  fontFamily: "Inter Variable",
  fontSize: 64,
  fontWeight: "700",
  fontStyle: "normal",
  textAlign: "left",
  lineHeight: 1.16,
  letterSpacing: 0,
};

const rect: CanvasObject = {
  id: "r1",
  type: "rectangle",
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  fill: "#000000",
  cornerRadius: 0,
};

const none = new Map<string, string>();
const sizes = (entries: [string, { width: number; height: number }][]) => new Map(entries);

describe("collectTextMeasurements", () => {
  it("reports a height difference beyond the tolerance, tagged with the model layout key", () => {
    const result = collectTextMeasurements([text], sizes([["t1", { width: 600, height: 72.32 }]]), none);
    expect(result).toEqual([{ objectId: "t1", width: 600, height: 72.32, layoutKey: textLayoutKey(text) }]);
  });

  it("ignores differences within the 0.5px tolerance", () => {
    expect(collectTextMeasurements([text], sizes([["t1", { width: 600.5, height: 74.74 }]]), none)).toEqual([]);
  });

  it("reports width only when it grows beyond the tolerance", () => {
    expect(collectTextMeasurements([text], sizes([["t1", { width: 600.6, height: 74.24 }]]), none)).toHaveLength(1);
    // narrower rendering never triggers a width sync
    expect(collectTextMeasurements([text], sizes([["t1", { width: 400, height: 74.24 }]]), none)).toEqual([]);
  });

  it("ignores non-text objects and unrendered text", () => {
    expect(collectTextMeasurements([rect, text], sizes([["r1", { width: 1, height: 1 }]]), none)).toEqual([]);
  });

  it("suppresses a measurement identical to one already sent", () => {
    const [measurement] = collectTextMeasurements([text], sizes([["t1", { width: 600, height: 72.32 }]]), none);
    const sent = new Map([["t1", measurementSignature(measurement)]]);
    expect(collectTextMeasurements([text], sizes([["t1", { width: 600, height: 72.32 }]]), sent)).toEqual([]);
    // a different size (or newer layout) is not suppressed
    expect(collectTextMeasurements([text], sizes([["t1", { width: 600, height: 80 }]]), sent)).toHaveLength(1);
    expect(collectTextMeasurements([{ ...text, text: "New" }], sizes([["t1", { width: 600, height: 72.32 }]]), sent)).toHaveLength(1);
  });
});
