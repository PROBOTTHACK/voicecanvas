import { describe, expect, it } from "vitest";
import { editorShortcutFor } from "./editorShortcuts";
import type { ShortcutKeyEvent } from "./historyShortcuts";

const body = { tagName: "BODY", isContentEditable: false } as unknown as EventTarget;

function key(k: string, mods: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent {
  return {
    key: k,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    isComposing: false,
    target: body,
    ...mods,
  };
}

describe("editorShortcutFor", () => {
  it("Escape clears the selection", () => {
    expect(editorShortcutFor(key("Escape"))).toBe("clear-selection");
    expect(editorShortcutFor(key("Escape", { shiftKey: true }))).toBe("clear-selection");
  });

  it.each([
    ["Ctrl+Escape", key("Escape", { ctrlKey: true })],
    ["Cmd+Escape", key("Escape", { metaKey: true })],
    ["Alt+Escape", key("Escape", { altKey: true })],
    ["already handled (e.g. gesture cancel)", key("Escape", { defaultPrevented: true })],
    ["IME composition", key("Escape", { isComposing: true })],
    ["in an input", key("Escape", { target: { tagName: "INPUT" } as unknown as EventTarget })],
    ["in contenteditable", key("Escape", { target: { tagName: "DIV", isContentEditable: true } as unknown as EventTarget })],
    ["other keys", key("a")],
    ["Delete (VC-004d)", key("Delete")],
    ["Ctrl+Z (history shortcut)", key("z", { ctrlKey: true })],
  ])("ignores %s", (_name, event) => {
    expect(editorShortcutFor(event)).toBeNull();
  });
});
