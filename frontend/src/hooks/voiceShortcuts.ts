import { useEffect } from "react";
import { startListening, stopListening } from "../features/voice/voiceController";
import { useVoiceStore } from "../store/voiceStore";
import { isCanvasTextEditing, isEditableTarget } from "./editableTarget";
import type { ShortcutKeyEvent } from "./historyShortcuts";

/** The push-to-talk key: hold to listen, release to send. (Space pans; V is the Select tool.) */
export const PUSH_TO_TALK_KEY = "m";

export interface VoiceKeyEvent extends ShortcutKeyEvent {
  type: string;
  repeat: boolean;
}

/**
 * Maps a key event to push-to-talk, or null.
 * - keydown M (no modifiers, not repeated) -> "start"; ignored while typing in a field or
 *   editing on-canvas text, during IME composition, or when another control handled it.
 * - keyup M -> "stop" (always, so a release is never missed; the hook only acts on it
 *   when M started the session).
 */
export function voiceKeyFor(event: VoiceKeyEvent): "start" | "stop" | null {
  if (event.key.toLowerCase() !== PUSH_TO_TALK_KEY) return null;
  if (event.type === "keyup") return "stop";
  if (event.type !== "keydown" || event.repeat) return null;
  if (event.defaultPrevented || event.isComposing) return null;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;
  if (isEditableTarget(event.target) || isCanvasTextEditing(event.target)) return null;
  return "start";
}

/** Hold M to talk. Releasing M, or the window losing focus, ends a session that M started. */
export function useVoiceShortcuts(): void {
  useEffect(() => {
    let heldByKey = false;
    const release = () => {
      if (!heldByKey) return;
      heldByKey = false;
      stopListening();
    };
    const onKey = (event: KeyboardEvent) => {
      const action = voiceKeyFor(event);
      if (action === "stop") {
        release();
        return;
      }
      if (action !== "start") return;
      event.preventDefault();
      if (useVoiceStore.getState().voice.status === "listening") return; // already open (mic button)
      startListening();
      heldByKey = useVoiceStore.getState().voice.status === "listening";
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", release);
    };
  }, []);
}
