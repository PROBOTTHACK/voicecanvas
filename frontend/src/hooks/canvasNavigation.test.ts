import { describe, expect, it } from "vitest";
import { isPanSpace, startsPan } from "./canvasNavigation";
import type { ShortcutKeyEvent } from "./historyShortcuts";

const body = { tagName: "BODY", isContentEditable: false } as unknown as EventTarget;
const key = (k: string, mods: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent => ({
  key: k,
  code: k === " " ? "Space" : undefined,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  defaultPrevented: false,
  isComposing: false,
  target: body,
  ...mods,
});

describe("isPanSpace", () => {
  it("Space on the page or a button holds pan mode", () => {
    expect(isPanSpace(key(" "))).toBe(true);
    expect(isPanSpace(key(" ", { target: { tagName: "BUTTON" } as unknown as EventTarget }))).toBe(true);
    expect(isPanSpace(key(" ", { shiftKey: true }))).toBe(true);
  });

  it.each([
    ["in an input", key(" ", { target: { tagName: "INPUT" } as unknown as EventTarget })],
    ["while editing text on the canvas (Fabric's textarea)", key(" ", { target: { tagName: "TEXTAREA" } as unknown as EventTarget })],
    ["in contenteditable", key(" ", { target: { tagName: "DIV", isContentEditable: true } as unknown as EventTarget })],
    ["with Ctrl", key(" ", { ctrlKey: true })],
    ["with Cmd", key(" ", { metaKey: true })],
    ["with Alt", key(" ", { altKey: true })],
    ["during IME composition", key(" ", { isComposing: true })],
    ["other keys", key("a")],
  ])("not %s", (_name, event) => {
    expect(isPanSpace(event)).toBe(false);
  });
});

describe("startsPan", () => {
  it("middle button always; left button only while Space is held; never right", () => {
    expect(startsPan(1, false)).toBe(true);
    expect(startsPan(0, true)).toBe(true);
    expect(startsPan(0, false)).toBe(false);
    expect(startsPan(2, true)).toBe(false);
  });
});
