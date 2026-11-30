import type { EditorContext } from "../../services/agent/agentClient";
import type { EditorState } from "../../store/editorStore";

/**
 * The compact context sent with each utterance. Only the page for now; selection, the
 * objects (type, box, label) and recent operations arrive in V-4. Never image data.
 */
export function buildEditorContext(state: Pick<EditorState, "document">): EditorContext {
  const { width, height, background } = state.document;
  return { canvas: { width, height, background } };
}
