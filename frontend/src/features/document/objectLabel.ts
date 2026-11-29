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
  image: "Image",
  icon: "Icon",
};

export function objectTypeLabel(type: CanvasObjectType): string {
  return TYPE_LABELS[type];
}

/** Title for an object's Properties section: its custom name, else its type. */
export function objectTitle(object: CanvasObject): string {
  return object.name?.trim() || TYPE_LABELS[object.type];
}

/** Human-readable label for an object: its custom name, else its type (a text uses its content). */
export function objectLabel(object: CanvasObject): string {
  const name = object.name?.trim();
  if (name) return name;
  if (object.type === "text") {
    const content = object.text.trim();
    return content.length > 0 ? content : TYPE_LABELS.text;
  }
  return TYPE_LABELS[object.type];
}
