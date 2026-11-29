import { afterEach, describe, expect, it } from "vitest";
import { createInitialToolState, useToolStore } from "../store/toolStore";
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

  it("Ctrl/Cmd + ] / [ reorder layers (Shift: to front / back), by physical key", () => {
    expect(editorShortcutFor(key("]", { ctrlKey: true, code: "BracketRight" }))).toBe("layer-forward");
    expect(editorShortcutFor(key("[", { metaKey: true, code: "BracketLeft" }))).toBe("layer-backward");
    expect(editorShortcutFor(key("}", { ctrlKey: true, shiftKey: true, code: "BracketRight" }))).toBe("layer-front");
    expect(editorShortcutFor(key("{", { ctrlKey: true, shiftKey: true, code: "BracketLeft" }))).toBe("layer-back");
  });

  it("Ctrl/Cmd+Shift+L locks, Ctrl/Cmd+Shift+H hides", () => {
    expect(editorShortcutFor(key("L", { ctrlKey: true, shiftKey: true }))).toBe("toggle-lock");
    expect(editorShortcutFor(key("h", { metaKey: true, shiftKey: true }))).toBe("hide");
  });

  it.each([
    ["Ctrl+] in an input", key("]", { ctrlKey: true, code: "BracketRight", target: { tagName: "INPUT" } as unknown as EventTarget })],
    ["Ctrl+Shift+L while editing text on the canvas", key("L", { ctrlKey: true, shiftKey: true, target: { tagName: "TEXTAREA" } as unknown as EventTarget })],
    ["Ctrl+Alt+]", key("]", { ctrlKey: true, altKey: true, code: "BracketRight" })],
    ["] without Ctrl", key("]", { code: "BracketRight" })],
    ["Ctrl+L (browser address bar)", key("l", { ctrlKey: true })],
    ["Ctrl+H (browser history)", key("h", { ctrlKey: true })],
  ])("no arrangement shortcut for %s", (_name, event) => {
    expect(editorShortcutFor(event)).toBeNull();
  });

  it("Ctrl/Cmd+G groups, Ctrl/Cmd+Shift+G ungroups (physical G key)", () => {
    expect(editorShortcutFor(key("g", { ctrlKey: true, code: "KeyG" }))).toBe("group");
    expect(editorShortcutFor(key("G", { metaKey: true, shiftKey: true, code: "KeyG" }))).toBe("ungroup");
    expect(editorShortcutFor(key("п", { ctrlKey: true, code: "KeyG" }))).toBe("group"); // non-Latin layout
  });

  it.each([
    ["Ctrl+G in an input", key("g", { ctrlKey: true, code: "KeyG", target: { tagName: "INPUT" } as unknown as EventTarget })],
    ["Ctrl+G while editing text on the canvas", key("g", { ctrlKey: true, code: "KeyG", target: { tagName: "TEXTAREA" } as unknown as EventTarget })],
    ["Ctrl+Alt+G", key("g", { ctrlKey: true, altKey: true, code: "KeyG" })],
    ["G without Ctrl", key("g", { code: "KeyG" })],
  ])("no group shortcut for %s", (_name, event) => {
    expect(editorShortcutFor(event)).toBeNull();
  });

  it("Ctrl/Cmd+S saves, +Shift saves as, Ctrl/Cmd+O opens (also from panel fields)", () => {
    expect(editorShortcutFor(key("s", { ctrlKey: true, code: "KeyS" }))).toBe("save");
    expect(editorShortcutFor(key("S", { metaKey: true, shiftKey: true, code: "KeyS" }))).toBe("save-as");
    expect(editorShortcutFor(key("o", { ctrlKey: true, code: "KeyO" }))).toBe("open");
    expect(editorShortcutFor(key("s", { ctrlKey: true, code: "KeyS", target: { tagName: "INPUT" } as unknown as EventTarget }))).toBe("save");
    // While typing on-canvas text: the browser's dialog is blocked, nothing is saved.
    expect(editorShortcutFor(key("s", { ctrlKey: true, code: "KeyS", target: { tagName: "TEXTAREA" } as unknown as EventTarget }))).toBe("file-blocked");
    expect(editorShortcutFor(key("s", { code: "KeyS" }))).toBeNull();
    expect(editorShortcutFor(key("s", { ctrlKey: true, altKey: true, code: "KeyS" }))).toBeNull();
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

describe("tool shortcuts", () => {
  afterEach(() => useToolStore.setState(createInitialToolState(), true));

  it("V selects, P draws (any case); not with modifiers or while typing", () => {
    expect(editorShortcutFor(key("v"))).toBe("tool-select");
    expect(editorShortcutFor(key("P"))).toBe("tool-pencil");
    expect(editorShortcutFor(key("p", { ctrlKey: true }))).toBeNull();
    expect(editorShortcutFor(key("p", { altKey: true }))).toBeNull();
    expect(editorShortcutFor(key("p", { shiftKey: true }))).toBeNull();
    expect(editorShortcutFor(key("p", { target: { tagName: "INPUT" } as unknown as EventTarget }))).toBeNull();
    expect(editorShortcutFor(key("p", { target: { tagName: "DIV", isContentEditable: true } as unknown as EventTarget }))).toBeNull();
  });

  it("Escape leaves the Pencil (instead of clearing the selection)", () => {
    useToolStore.setState({ tool: "pencil" });
    expect(editorShortcutFor(key("Escape"))).toBe("tool-select");
    // Already handled (a stroke in progress, cancelled by the pencil): nothing more.
    expect(editorShortcutFor(key("Escape", { defaultPrevented: true }))).toBeNull();
  });
});
