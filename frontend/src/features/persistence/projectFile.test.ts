import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../document/createDocument";
import { parseProject, projectFileName, PROJECT_FORMAT, serializeProject } from "./projectFile";
import { richDocument } from "./richDocument.fixture";

describe("project file", () => {
  it("save -> open gives back exactly the same document", () => {
    const doc = richDocument();
    const text = serializeProject(doc, "2026-01-02T00:00:00.000Z");
    expect(JSON.parse(text)).toMatchObject({ format: PROJECT_FORMAT, version: 3, savedAt: "2026-01-02T00:00:00.000Z" });
    const parsed = parseProject(text);
    expect(parsed.ok && parsed.value).toEqual(doc);
  });

  it("refuses files that aren't projects, and newer versions", () => {
    const doc = createEmptyDocument();
    expect(parseProject("not json")).toEqual({ ok: false, message: "This file isn't a VoiceCanvas project." });
    expect(parseProject("[1, 2]")).toMatchObject({ ok: false, message: "This file isn't a VoiceCanvas project." });
    expect(parseProject(JSON.stringify({ format: "other", version: 1, document: doc }))).toMatchObject({ ok: false });
    expect(parseProject(JSON.stringify({ format: PROJECT_FORMAT, version: 0, document: doc }))).toMatchObject({ ok: false });
    expect(parseProject(JSON.stringify({ format: PROJECT_FORMAT, version: 4, document: doc }))).toEqual({
      ok: false,
      message: "This project was made with a newer version of VoiceCanvas. Update the app to open it.",
    });
  });

  it("a version 1 file (before uploads) opens with no assets", () => {
    const { assets: _assets, ...v1Document } = createEmptyDocument();
    const parsed = parseProject(JSON.stringify({ format: PROJECT_FORMAT, version: 1, savedAt: "", document: v1Document }));
    expect(parsed).toEqual({ ok: true, value: { ...v1Document, assets: {} } });
  });

  it("older versions are upgraded step by step before validation", () => {
    const doc = createEmptyDocument();
    // A pretend version 1 stored the design under "design"; version 2 calls it "document".
    const v1 = JSON.stringify({ format: PROJECT_FORMAT, version: 1, design: doc });
    const migrations = { 1: ({ design, ...rest }: Record<string, unknown>) => ({ ...rest, document: design }) };
    expect(parseProject(v1, migrations, 2)).toEqual({ ok: true, value: doc });
    expect(parseProject(v1, {}, 2)).toMatchObject({ ok: false }); // no upgrade path
  });

  it("file names are safe and never empty", () => {
    expect(projectFileName("Spring poster")).toBe("Spring poster.vcanvas");
    expect(projectFileName('a/b\\c:d*e?"f<g>h|i')).toBe("a b c d e f g h i.vcanvas");
    expect(projectFileName("   ")).toBe("Untitled design.vcanvas");
  });
});
