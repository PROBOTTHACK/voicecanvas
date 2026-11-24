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

  it("Ctrl/Cmd+B, I, U toggle text formatting", () => {
    expect(editorShortcutFor(key("b", { ctrlKey: true }))).toBe("text-bold");
    expect(editorShortcutFor(key("i", { metaKey: true }))).toBe("text-italic");
    expect(editorShortcutFor(key("U", { ctrlKey: true }))).toBe("text-underline"); // Caps Lock
  });

  it.each([
    ["B without modifier", key("b")],
    ["Ctrl+Shift+B", key("b", { ctrlKey: true, shiftKey: true })],
    ["Ctrl+Alt+I", key("i", { ctrlKey: true, altKey: true })],
    ["Ctrl+B in an input", key("b", { ctrlKey: true, target: { tagName: "INPUT" } as unknown as EventTarget })],
    ["Ctrl+B while editing text on the canvas (Fabric's textarea)", key("b", { ctrlKey: true, target: { tagName: "TEXTAREA" } as unknown as EventTarget })],
    ["Ctrl+B during IME composition", key("b", { ctrlKey: true, isComposing: true })],
    ["Ctrl+X (not a formatting key)", key("x", { ctrlKey: true })],
  ])("no formatting shortcut for %s", (_name, event) => {
    expect(editorShortcutFor(event)).toBeNull();
  });

  it("Ctrl/Cmd + = / − zoom (also while typing: they never type anything)", () => {
    expect(editorShortcutFor(key("=", { ctrlKey: true }))).toBe("zoom-in");
    expect(editorShortcutFor(key("+", { metaKey: true, shiftKey: true }))).toBe("zoom-in");
    expect(editorShortcutFor(key("-", { ctrlKey: true }))).toBe("zoom-out");
    expect(editorShortcutFor(key("=", { ctrlKey: true, target: { tagName: "INPUT" } as unknown as EventTarget }))).toBe("zoom-in");
    expect(editorShortcutFor(key("=", { ctrlKey: true, altKey: true }))).toBeNull();
  });

  it("Shift+1 fits, Shift+0 is 100% (physical keys)", () => {
    expect(editorShortcutFor(key("!", { shiftKey: true, code: "Digit1" }))).toBe("zoom-fit");
    expect(editorShortcutFor(key(")", { shiftKey: true, code: "Digit0" }))).toBe("zoom-100");
  });

  it.each([
    ["1 without Shift", key("1", { code: "Digit1" })],
    ["Shift+1 in an input (types '!')", key("!", { shiftKey: true, code: "Digit1", target: { tagName: "INPUT" } as unknown as EventTarget })],
    ["Shift+1 while editing text on the canvas", key("!", { shiftKey: true, code: "Digit1", target: { tagName: "TEXTAREA" } as unknown as EventTarget })],
    ["Ctrl+Shift+1", key("!", { shiftKey: true, ctrlKey: true, code: "Digit1" })],
    ["Shift+1 during IME", key("!", { shiftKey: true, code: "Digit1", isComposing: true })],
  ])("no zoom shortcut for %s", (_name, event) => {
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
