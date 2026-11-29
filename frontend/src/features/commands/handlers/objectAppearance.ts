import { DEFAULT_STROKE } from "../../document/defaults";
import { STROKED_TYPES, type LeafObject } from "../../../types/document";
import { GROUP_TRANSFORM_MESSAGE } from "./objectRotate";
import { patchTargets, withoutKeys } from "../patchTargets";
import type { CommandHandler, HandlerOutcome } from "../types";
import { checkColor, checkEnum, checkNumber, OPACITY_RULE, STROKE_STYLES, STROKE_WIDTH_RULE, type Check } from "../validation";

/*
 * Appearance commands (EX-3). All are multi-target, atomic and undoable via
 * `patchTargets`. Styling (stroke, opacity, corner radius) is allowed on
 * locked objects; flipping is a geometric change and is not.
 */

const STROKED: readonly LeafObject["type"][] = STROKED_TYPES;
const LOCKED_GEOMETRY = ["That object is locked.", "One of those objects is locked, so nothing changed."] as const;

const rejected = (message: string): HandlerOutcome => ({ kind: "rejected", message });

/**
 * `object.change_stroke { objectIds, stroke?, strokeWidth?, strokeStyle? }`
 * for rectangles and circles. `stroke: null` removes the stroke (color, width
 * and style). Adding a color to a shape without a stroke gives it the default
 * width. Width/style alone need an existing stroke. A solid style is stored
 * as the absence of `strokeStyle`.
 */
export const objectChangeStrokeHandler: CommandHandler = {
  parameterKeys: ["objectIds", "stroke", "strokeWidth", "strokeStyle"],

  execute(document, params): HandlerOutcome {
    const removing = params.stroke === null;
    let color: Check<string> | null = null;
    if (params.stroke !== undefined && !removing) color = checkColor(params.stroke, "The stroke color");
    const width = params.strokeWidth === undefined ? null : checkNumber(params.strokeWidth, "The stroke width", STROKE_WIDTH_RULE);
    const style = params.strokeStyle === undefined ? null : checkEnum(params.strokeStyle, STROKE_STYLES, "The stroke style");
    const nothingGiven = params.stroke === undefined && width === null && style === null;

    return patchTargets(document, params.objectIds, {
      types: STROKED,
      typeMessage: ["Only shapes have a stroke.", "Only shapes have a stroke; one of those objects isn't a shape."],
      patch: (object) => {
        if (nothingGiven) return { ok: false, message: "Tell me which stroke setting to change." };
        if (object.type === "line" || object.type === "path") {
          // A line's or drawing's stroke is the object itself: it can't be removed and is at least 1 px.
          const noun = object.type === "line" ? "line" : "drawing";
          if (removing) return { ok: false, message: `A ${noun} always has a stroke; delete the ${noun} instead.` };
          if (width?.ok && width.value < 1) return { ok: false, message: `A ${noun}'s stroke width must be at least 1 px.` };
        }
        if (removing) {
          if (width !== null || style !== null) return { ok: false, message: "A removed stroke can't have a width or style." };
          return { ok: true, value: withoutKeys(object, ["stroke", "strokeWidth", "strokeStyle"]) };
        }
        if (color && !color.ok) return color;
        if (width && !width.ok) return width;
        if (style && !style.ok) return style;
        if (!color && object.stroke === undefined) return { ok: false, message: "Add a stroke color first." };
        let next: LeafObject = { ...object };
        if (color) next.stroke = color.value;
        if (width) next.strokeWidth = width.value;
        else if (next.strokeWidth === undefined) next.strokeWidth = DEFAULT_STROKE.width;
        if (style) next = style.value === "solid" ? withoutKeys(next, ["strokeStyle"]) : { ...next, strokeStyle: style.value };
        if (next.type === "line") next = { ...next, height: next.strokeWidth };
        return { ok: true, value: next };
      },
      changedKeys: ["stroke", "strokeWidth", "strokeStyle", "height"],
      messages: {
        applied: removing ? "Removed the stroke." : "Updated the stroke.",
        appliedMany: (count) => (removing ? `Removed the stroke of ${count} shapes.` : `Updated the stroke of ${count} shapes.`),
        unchanged: "The stroke is already like that.",
        unchangedMany: "Those strokes are already like that.",
      },
    });
  },
};

/** `object.change_opacity { objectIds, opacity }` (0-1) for any objects. */
export const objectChangeOpacityHandler: CommandHandler = {
  parameterKeys: ["objectIds", "opacity"],

  execute(document, params): HandlerOutcome {
    const opacity = params.opacity === undefined ? null : checkNumber(params.opacity, "The opacity", OPACITY_RULE);
    return patchTargets(document, params.objectIds, {
      patch: (object) => {
        if (opacity === null) return { ok: false, message: "Tell me which opacity to use." };
        if (!opacity.ok) return opacity;
        return { ok: true, value: { ...object, opacity: opacity.value } };
      },
      changedKeys: ["opacity"],
      messages: {
        applied: `Set the opacity to ${percent(opacity)}.`,
        appliedMany: (count) => `Set the opacity of ${count} objects to ${percent(opacity)}.`,
        unchanged: `The opacity is already ${percent(opacity)}.`,
        unchangedMany: `Those objects are already at ${percent(opacity)}.`,
      },
    });
  },
};

const percent = (opacity: Check<number> | null) => (opacity?.ok ? `${Math.round(opacity.value * 100)}%` : "");

/**
 * `object.change_corner_radius { objectIds, cornerRadius }` for rectangles.
 * Each radius is clamped to half that rectangle's smaller side (as on
 * creation and resize).
 */
export const objectChangeCornerRadiusHandler: CommandHandler = {
  parameterKeys: ["objectIds", "cornerRadius"],

  execute(document, params): HandlerOutcome {
    const radius = params.cornerRadius === undefined ? null : checkNumber(params.cornerRadius, "The corner radius", { min: 0, max: 5000, unit: "px" });
    return patchTargets(document, params.objectIds, {
      types: ["rectangle"],
      typeMessage: ["Only rectangles have a corner radius.", "Only rectangles have a corner radius; one of those objects isn't a rectangle."],
      patch: (object) => {
        if (radius === null) return { ok: false, message: "Tell me which corner radius to use." };
        if (!radius.ok) return radius;
        if (object.type !== "rectangle") return { ok: true, value: object };
        return { ok: true, value: { ...object, cornerRadius: Math.min(radius.value, Math.min(object.width, object.height) / 2) } };
      },
      changedKeys: ["cornerRadius"],
      messages: {
        applied: "Changed the corner radius.",
        appliedMany: (count) => `Changed the corner radius of ${count} rectangles.`,
        unchanged: "The corner radius is already like that.",
        unchangedMany: "Those rectangles already have that corner radius.",
      },
    });
  },
};

/**
 * `object.flip { objectIds, axis }`: toggles each object's horizontal or
 * vertical mirroring in place (about its own center; position, size and
 * rotation unchanged). A flag is stored only while set. Locked objects
 * can't be flipped (a geometric change).
 */
export const objectFlipHandler: CommandHandler = {
  parameterKeys: ["objectIds", "axis"],

  execute(document, params): HandlerOutcome {
    if (params.axis === undefined) return rejected("Tell me whether to flip horizontally or vertically.");
    const axis = checkEnum(params.axis, ["horizontal", "vertical"] as const, "The flip direction");
    if (!axis.ok) return rejected(axis.message);
    const key = axis.value === "horizontal" ? "flipX" : "flipY";
    return patchTargets(document, params.objectIds, {
      groups: "reject",
      groupMessage: GROUP_TRANSFORM_MESSAGE,
      lockedMessage: LOCKED_GEOMETRY,
      patch: (object) => ({ ok: true, value: object[key] ? withoutKeys(object, [key]) : { ...object, [key]: true } }),
      changedKeys: [key],
      messages: {
        applied: `Flipped the object ${axis.value}ly.`,
        appliedMany: (count) => `Flipped ${count} objects ${axis.value}ly.`,
        unchanged: "Nothing flipped.",
        unchangedMany: "Nothing flipped.",
      },
    });
  },
};
