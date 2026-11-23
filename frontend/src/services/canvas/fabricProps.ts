import type { EllipseProps, RectProps } from "fabric";
import type { CanvasObject, CircleObject, RectangleObject } from "../../types/document";

/*
 * Pure model -> Fabric property mapping (type-only Fabric imports, so it is
 * unit-testable without a canvas).
 *
 * Fabric v7 defaults to a center origin; we set it explicitly anyway and
 * convert the model's top-left x/y of the unrotated box to the box center:
 *   left = x + width / 2, top = y + height / 2, angle = rotation.
 * With a center origin the stroke is centered on the edge and never shifts the
 * object's position. Values stay in document pixels; zoom lives only in the
 * canvas viewport transform.
 */

export const DEFAULT_STROKE_WIDTH = 1;

type BaseProps = Pick<
  RectProps,
  | "originX"
  | "originY"
  | "left"
  | "top"
  | "angle"
  | "opacity"
  | "visible"
  | "fill"
  | "stroke"
  | "strokeWidth"
  | "strokeUniform"
  | "selectable"
  | "evented"
>;

export function baseProps(object: CanvasObject): BaseProps {
  const hasStroke = object.stroke !== undefined;
  return {
    originX: "center",
    originY: "center",
    left: object.x + object.width / 2,
    top: object.y + object.height / 2,
    angle: object.rotation,
    opacity: object.opacity,
    visible: object.visible,
    fill: object.fill,
    stroke: hasStroke ? object.stroke! : null,
    strokeWidth: hasStroke ? (object.strokeWidth ?? DEFAULT_STROKE_WIDTH) : 0,
    strokeUniform: true,
    // Non-interactive until VC-004 adds canvas -> model gesture sync.
    selectable: false,
    evented: false,
  };
}

export type RectFabricProps = BaseProps & Pick<RectProps, "width" | "height" | "rx" | "ry">;

export function rectProps(rect: RectangleObject): RectFabricProps {
  return {
    ...baseProps(rect),
    width: rect.width,
    height: rect.height,
    rx: rect.cornerRadius,
    ry: rect.cornerRadius,
  };
}

export type EllipseFabricProps = BaseProps & Pick<EllipseProps, "rx" | "ry">;

/** Circles render as ellipses so width/height can differ after resize (VC-004). */
export function ellipseProps(circle: CircleObject): EllipseFabricProps {
  return {
    ...baseProps(circle),
    rx: circle.width / 2,
    ry: circle.height / 2,
  };
}
