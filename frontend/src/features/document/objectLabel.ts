import type { CanvasObject, CanvasObjectType } from "../../types/document";

const TYPE_LABELS: Record<CanvasObjectType, string> = {
  rectangle: "Rectangle",
  circle: "Circle",
  triangle: "Triangle",
  polygon: "Polygon",
  star: "Star",
  line: "Line",
  path: "Drawing",
  text: "Text",
  group: "Group",
};

export function objectTypeLabel(type: CanvasObjectType): string {
  return TYPE_LABELS[type];
}

/** Human-readable label for an object (text objects use their content). */
export function objectLabel(object: CanvasObject): string {
  if (object.type === "group") return object.name?.trim() || TYPE_LABELS.group;
  if (object.type === "text") {
    const content = object.text.trim();
    return content.length > 0 ? content : TYPE_LABELS.text;
  }
  return TYPE_LABELS[object.type];
}
