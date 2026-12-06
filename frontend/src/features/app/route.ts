import { create } from "zustand";
import { useEditorStore } from "../../store/editorStore";
import { createDraft, flushAutosave, openDraftResult, refreshDrafts } from "../persistence/drafts";
import { IMAGES_UNAVAILABLE } from "../persistence/imageStorage";
import { useProjectMessage } from "../persistence/projectActions";
import { HOME_HASH, designHash, navigate, parseRoute, type Route } from "./location";

/*
 * Which screen shows (EX-16), following the address: Home, or the editor on
 * the design named in it. Entering the editor opens that draft unless it is
 * already the open design; an unknown design goes Home with a message.
 * Leaving for Home writes pending autosave work first, so the cards are
 * current. Address changes are handled one at a time, in order.
 */

export type Screen = "loading" | "home" | "editor";
export const useScreen = create<{ screen: Screen }>()(() => ({ screen: "loading" }));

export const DESIGN_NOT_FOUND = "That design couldn't be found.";

async function apply(route: Route): Promise<void> {
  const { screen } = useScreen.getState();
  switch (route.screen) {
    case "home":
      if (screen === "editor") await flushAutosave();
      await refreshDrafts().catch(() => []);
      useScreen.setState({ screen: "home" });
      return;
    case "new": {
      const id = await createDraft();
      useScreen.setState({ screen: "editor" });
      navigate(designHash(id), { replace: true });
      return;
    }
    case "editor": {
      // Already open (just created, opened from a file, or a reload of the same design's address).
      if (useEditorStore.getState().document.id === route.id && screen !== "loading") {
        useScreen.setState({ screen: "editor" });
        return;
      }
      if (screen === "editor") await flushAutosave();
      const opened = await openDraftResult(route.id);
      if (opened === "opened") {
        useProjectMessage.setState({ message: null });
        useScreen.setState({ screen: "editor" });
        return;
      }
      useProjectMessage.setState({ message: opened === "images-unavailable" ? IMAGES_UNAVAILABLE : DESIGN_NOT_FOUND });
      navigate(HOME_HASH, { replace: true });
      return;
    }
  }
}

let queue: Promise<void> = Promise.resolve();
const enqueue = () => (queue = queue.then(() => apply(parseRoute(window.location.hash))).catch(() => undefined));

/** Shows the screen for the current address and follows later changes; resolves once the first screen is ready. */
export function startRouting(): Promise<void> {
  window.addEventListener("hashchange", () => void enqueue());
  return enqueue();
}
