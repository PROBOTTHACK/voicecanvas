import { Circle, Group, Hexagon, Image as ImageIcon, Shapes, PenLine, Slash, Square, Star, Triangle, Type, type LucideIcon } from "lucide-react";
import type { CanvasObjectType } from "../../types/document";

/** One icon per object type (Layers rows, toolbar). */
export const OBJECT_TYPE_ICONS: Record<CanvasObjectType, LucideIcon> = {
  rectangle: Square,
  circle: Circle,
  triangle: Triangle,
  polygon: Hexagon,
  star: Star,
  line: Slash,
  path: PenLine,
  text: Type,
  group: Group,
  image: ImageIcon,
  icon: Shapes,
};
