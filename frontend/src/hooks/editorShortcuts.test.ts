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
    ["Ctrl+Z (history shortcut)", key("z", { ctrlKey: true })],
  ])("ignores %s", (_name, event) => {
    expect(editorShortcutFor(event)).toBeNull();
  });

  it("Delete and Backspace delete the selection", () => {
    expect(editorShortcutFor(key("Delete"))).toBe("delete-selection");
    expect(editorShortcutFor(key("Backspace"))).toBe("delete-selection");
    expect(editorShortcutFor(key("Delete", { shiftKey: true }))).toBe("delete-selection");
  });

  it.each([
    ["Backspace in an input (keeps editing text)", key("Backspace", { target: { tagName: "INPUT" } as unknown as EventTarget })],
    ["Delete in a textarea", key("Delete", { target: { tagName: "TEXTAREA" } as unknown as EventTarget })],
    ["Backspace in contenteditable", key("Backspace", { target: { tagName: "DIV", isContentEditable: true } as unknown as EventTarget })],
    ["Ctrl+Backspace", key("Backspace", { ctrlKey: true })],
    ["Cmd+Backspace", key("Backspace", { metaKey: true })],
    ["Alt+Delete", key("Delete", { altKey: true })],
    ["IME composition", key("Backspace", { isComposing: true })],
    ["already handled", key("Delete", { defaultPrevented: true })],
  ])("does not delete on %s", (_name, event) => {
    expect(editorShortcutFor(event)).toBeNull();
  });
});
