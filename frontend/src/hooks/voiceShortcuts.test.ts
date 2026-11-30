import { describe, expect, it } from "vitest";
import { voiceKeyFor, type VoiceKeyEvent } from "./voiceShortcuts";

const body = { tagName: "BODY", isContentEditable: false } as unknown as EventTarget;

function key(k: string, type: "keydown" | "keyup" = "keydown", mods: Partial<VoiceKeyEvent> = {}): VoiceKeyEvent {
  return {
    type,
    key: k,
    repeat: false,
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

describe("voiceKeyFor", () => {
  it("M down starts, M up stops", () => {
    expect(voiceKeyFor(key("m"))).toBe("start");
    expect(voiceKeyFor(key("M"))).toBe("start"); // Caps Lock
    expect(voiceKeyFor(key("m", "keyup"))).toBe("stop");
    expect(voiceKeyFor(key("M", "keyup", { shiftKey: true }))).toBe("stop");
  });

  it.each([
    ["auto-repeat", key("m", "keydown", { repeat: true })],
    ["Ctrl+M", key("m", "keydown", { ctrlKey: true })],
    ["Cmd+M", key("m", "keydown", { metaKey: true })],
    ["Alt+M", key("m", "keydown", { altKey: true })],
    ["Shift+M", key("M", "keydown", { shiftKey: true })],
    ["already handled", key("m", "keydown", { defaultPrevented: true })],
    ["IME composition", key("m", "keydown", { isComposing: true })],
    ["typing in an input", key("m", "keydown", { target: { tagName: "INPUT" } as unknown as EventTarget })],
    ["editing on-canvas text", key("m", "keydown", { target: { tagName: "TEXTAREA" } as unknown as EventTarget })],
    ["contenteditable", key("m", "keydown", { target: { tagName: "DIV", isContentEditable: true } as unknown as EventTarget })],
    ["other keys", key("v")],
    ["Space (pans)", key(" ")],
  ])("ignores %s", (_name, event) => {
    expect(voiceKeyFor(event)).toBeNull();
  });
});
