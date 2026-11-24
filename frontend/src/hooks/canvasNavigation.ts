import { useEffect, type RefObject } from "react";
import { panView, zoomAtPoint } from "../features/viewport/navigation";
import type { FabricCanvasAdapter } from "../services/canvas/FabricCanvasAdapter";
import { wheelPan, wheelZoomFactor } from "../utils/viewport";
import { isEditableTarget } from "./editableTarget";
import type { ShortcutKeyEvent } from "./historyShortcuts";

/** Space (no modifiers, not repeating text input) holds pan mode. */
export function isPanSpace(event: ShortcutKeyEvent): boolean {
  if (event.key !== " " && event.code !== "Space") return false;
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return false;
  // Typing in fields and on-canvas text editing (Fabric's hidden textarea) keep their space.
  return !isEditableTarget(event.target);
}

/** Which pointer presses start a pan: middle button always; left button while Space is held. */
export function startsPan(button: number, spaceHeld: boolean): boolean {
  return button === 1 || (button === 0 && spaceHeld);
}

interface NavigationRefs {
  /** The workspace element (wheel target). */
  workspace: RefObject<HTMLElement | null>;
  /** The element containing the canvas (pan presses are taken here before Fabric sees them). */
  host: RefObject<HTMLElement | null>;
  adapter: RefObject<FabricCanvasAdapter | null>;
}

/**
 * Canvas navigation input. View changes go through `features/viewport`
 * (never the document or history).
 * - Ctrl/Cmd+wheel (and trackpad pinch) zooms about the pointer; plain wheel
 *   pans vertically, Shift+wheel horizontally. The browser's own zoom and
 *   scrolling are prevented inside the workspace.
 * - Space+drag and middle-button drag pan. The press is consumed in the
 *   capture phase (and its default prevented, which also suppresses the
 *   compatibility mouse events), so Fabric never sees it: nothing is selected,
 *   moved or transformed. While Space is held the adapter finds no targets.
 * - A pan ends on release (also outside the workspace, via pointer capture),
 *   on pointer cancel, and when the window loses focus. Space is ignored while
 *   typing in fields or editing text on the canvas, and during a canvas gesture.
 */
export function useCanvasNavigation({ workspace, host, adapter }: NavigationRefs): void {
  useEffect(() => {
    const workspaceEl = workspace.current;
    const hostEl = host.current;
    if (!workspaceEl || !hostEl) return;

    let spaceHeld = false;
    let drag: { pointerId: number; x: number; y: number } | null = null;

    const setMode = () => adapter.current?.setPanMode(drag ? "dragging" : spaceHeld ? "ready" : "off");

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const rect = hostEl.getBoundingClientRect();
        zoomAtPoint(wheelZoomFactor(event.deltaY, event.deltaMode), { x: event.clientX - rect.left, y: event.clientY - rect.top });
      } else {
        const delta = wheelPan(event.deltaX, event.deltaY, event.deltaMode, event.shiftKey);
        panView(delta.x, delta.y);
      }
    };

    const endDrag = () => {
      if (!drag) return;
      if (hostEl.hasPointerCapture(drag.pointerId)) hostEl.releasePointerCapture(drag.pointerId);
      drag = null;
      setMode();
    };

    const onPointerDown = (event: PointerEvent) => {
      if (drag || !startsPan(event.button, spaceHeld) || adapter.current?.isGestureActive()) return;
      // Before Fabric (capture phase): Fabric must never see a pan press.
      event.preventDefault();
      event.stopPropagation();
      drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      hostEl.setPointerCapture(event.pointerId);
      setMode();
    };
    // Belt and braces for engines that still deliver the compatibility mousedown.
    const onMouseDown = (event: MouseEvent) => {
      if (drag || event.button === 1) {
        event.preventDefault(); // also no middle-button autoscroll
        event.stopPropagation();
      }
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      panView(event.clientX - drag.x, event.clientY - drag.y);
      drag.x = event.clientX;
      drag.y = event.clientY;
    };
    const onPointerUp = (event: PointerEvent) => {
      if (drag && event.pointerId === drag.pointerId) endDrag();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isPanSpace(event)) return;
      if (!spaceHeld && adapter.current?.isGestureActive()) return; // don't hijack a drag/resize in progress
      event.preventDefault(); // no page scroll, no button activation
      if (!spaceHeld) {
        spaceHeld = true;
        setMode();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!spaceHeld || (event.key !== " " && event.code !== "Space")) return;
      event.preventDefault(); // a focused button would otherwise click on Space release
      spaceHeld = false;
      endDrag();
      setMode();
    };
    const onBlur = () => {
      spaceHeld = false;
      endDrag();
      setMode();
    };

    workspaceEl.addEventListener("wheel", onWheel, { passive: false });
    hostEl.addEventListener("pointerdown", onPointerDown, true);
    hostEl.addEventListener("mousedown", onMouseDown, true);
    hostEl.addEventListener("pointermove", onPointerMove);
    hostEl.addEventListener("pointerup", onPointerUp);
    hostEl.addEventListener("pointercancel", onPointerUp);
    hostEl.addEventListener("lostpointercapture", onPointerUp);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      workspaceEl.removeEventListener("wheel", onWheel);
      hostEl.removeEventListener("pointerdown", onPointerDown, true);
      hostEl.removeEventListener("mousedown", onMouseDown, true);
      hostEl.removeEventListener("pointermove", onPointerMove);
      hostEl.removeEventListener("pointerup", onPointerUp);
      hostEl.removeEventListener("pointercancel", onPointerUp);
      hostEl.removeEventListener("lostpointercapture", onPointerUp);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      // No adapter reset here: on unmount the adapter is disposed with the stage.
    };
  }, [workspace, host, adapter]);
}
