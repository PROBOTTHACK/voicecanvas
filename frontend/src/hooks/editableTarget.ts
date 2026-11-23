interface MaybeEditable {
  tagName?: unknown;
  isContentEditable?: unknown;
}

const TEXT_ENTRY_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/**
 * True for input/textarea/select and any contenteditable element (incl.
 * descendants). Editor keyboard shortcuts never act on these targets.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (target === null || typeof target !== "object") return false;
  const element = target as MaybeEditable;
  if (element.isContentEditable === true) return true;
  return typeof element.tagName === "string" && TEXT_ENTRY_TAGS.has(element.tagName.toUpperCase());
}
