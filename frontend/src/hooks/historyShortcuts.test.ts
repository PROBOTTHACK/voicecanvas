import { describe, expect, it } from "vitest";
import { historyShortcutFor, isEditableTarget, type ShortcutKeyEvent } from "./historyShortcuts";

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

describe("historyShortcutFor", () => {
  it.each([
    ["Ctrl+Z", key("z", { ctrlKey: true }), "undo"],
    ["Cmd+Z", key("z", { metaKey: true }), "undo"],
    ["Ctrl+Shift+Z", key("Z", { ctrlKey: true, shiftKey: true }), "redo"],
    ["Cmd+Shift+Z", key("Z", { metaKey: true, shiftKey: true }), "redo"],
    ["Ctrl+Y", key("y", { ctrlKey: true }), "redo"],
    ["Ctrl+Z with Caps Lock", key("Z", { ctrlKey: true }), "undo"],
  ])("%s", (_name, event, expected) => {
    expect(historyShortcutFor(event)).toBe(expected);
  });

  it.each([
    ["plain Z", key("z")],
    ["Shift+Z", key("Z", { shiftKey: true })],
    ["Ctrl+Alt+Z", key("z", { ctrlKey: true, altKey: true })],
    ["AltGr (Ctrl+Alt) character", key("ż", { ctrlKey: true, altKey: true })],
    ["Cmd+Y (browser history on macOS)", key("y", { metaKey: true })],
    ["Ctrl+Shift+Y", key("Y", { ctrlKey: true, shiftKey: true })],
    ["Ctrl+X", key("x", { ctrlKey: true })],
  ])("ignores %s", (_name, event) => {
    expect(historyShortcutFor(event)).toBeNull();
  });

  it.each([
    ["Control", { ctrlKey: true }],
    ["Meta", { metaKey: true }],
    ["Shift", { ctrlKey: true, shiftKey: true }],
  ])("ignores the separate %s modifier keydown that precedes the letter", (k, mods) => {
    expect(historyShortcutFor(key(k, mods))).toBeNull();
  });

  it("ignores events another control already handled", () => {
    expect(historyShortcutFor(key("z", { ctrlKey: true, defaultPrevented: true }))).toBeNull();
  });

  it("ignores IME composition", () => {
    expect(historyShortcutFor(key("z", { ctrlKey: true, isComposing: true }))).toBeNull();
  });

  it.each(["INPUT", "TEXTAREA", "SELECT", "input"])("ignores shortcuts typed into %s", (tagName) => {
    const target = { tagName, isContentEditable: false } as unknown as EventTarget;
    expect(historyShortcutFor(key("z", { ctrlKey: true, target }))).toBeNull();
    expect(historyShortcutFor(key("y", { ctrlKey: true, target }))).toBeNull();
  });

  it("ignores shortcuts inside contenteditable elements", () => {
    const target = { tagName: "DIV", isContentEditable: true } as unknown as EventTarget;
    expect(historyShortcutFor(key("z", { metaKey: true, target }))).toBeNull();
  });
});

describe("isEditableTarget", () => {
  it("is false for null and non-editable elements", () => {
    expect(isEditableTarget(null)).toBe(false);
    expect(isEditableTarget(body)).toBe(false);
    expect(isEditableTarget({ tagName: "BUTTON", isContentEditable: false } as unknown as EventTarget)).toBe(false);
  });
});
