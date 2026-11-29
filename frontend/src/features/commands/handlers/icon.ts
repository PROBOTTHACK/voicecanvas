import { DEFAULT_OBJECT_STATE } from "../../document/defaults";
import { normalizeRotation, roundCoordinate } from "../../document/geometry";
import { topLeftFor } from "../../images/fitImage";
import { checkIconNodes, iconLabel, LINE_WEIGHT } from "../../icons/iconRules";
import type { IconObject } from "../../../types/document";
import { MAX_NAME_LENGTH } from "./rename";
import { patchTargets } from "../patchTargets";
import type { CommandHandler, HandlerOutcome } from "../types";
import { checkColor, checkNumber, DIMENSION_RULE, optionalNumber, POSITION_RULE } from "../validation";

/*
 * Library icons (EX-13). `icon.create` adds an icon with its drawing (the
 * nodes are stored in the document and validated like a file would be);
 * placement is the engine's: a square of 20% of the page, centered on the
 * page or on (cx, cy). `icon.update` restyles icons (color, line weight),
 * also those inside a group; styling, so allowed on locked icons.
 */

/** Default icon size as a fraction of the page's smaller side. */
export const ICON_INSERT_SIZE = 0.2;
export const DEFAULT_ICON_COLOR = "#111111";

const rejected = (message: string): HandlerOutcome => ({ kind: "rejected", message });

export const iconCreateHandler: CommandHandler = {
  parameterKeys: ["icon", "nodes", "x", "y", "cx", "cy", "size", "color", "rotation"],
  execute(document, params, ctx) {
    if (typeof params.icon !== "string" || params.icon.trim().length === 0 || params.icon.length > MAX_NAME_LENGTH) return rejected("Choose an icon to add.");
    const nodes = checkIconNodes(params.nodes);
    if (!nodes.ok) return rejected(nodes.message);
    const defaultSize = roundCoordinate(Math.min(document.width, document.height) * ICON_INSERT_SIZE);
    const size = optionalNumber(params, "size", "The icon's size", DIMENSION_RULE, defaultSize);
    if (!size.ok) return rejected(size.message);
    if ((params.x !== undefined || params.y !== undefined) && (params.cx !== undefined || params.cy !== undefined)) {
      return rejected("Give the icon's top-left or its center, not both.");
    }
    const cx = optionalNumber(params, "cx", "The icon's center x", POSITION_RULE, document.width / 2);
    if (!cx.ok) return rejected(cx.message);
    const cy = optionalNumber(params, "cy", "The icon's center y", POSITION_RULE, document.height / 2);
    if (!cy.ok) return rejected(cy.message);
    const box = { width: size.value, height: size.value };
    const centered = topLeftFor(box, cx.value, cy.value);
    const x = optionalNumber(params, "x", "The icon's x position", POSITION_RULE, centered.x);
    if (!x.ok) return rejected(x.message);
    const y = optionalNumber(params, "y", "The icon's y position", POSITION_RULE, centered.y);
    if (!y.ok) return rejected(y.message);
    const color = params.color === undefined ? { ok: true as const, value: DEFAULT_ICON_COLOR } : checkColor(params.color, "The icon color");
    if (!color.ok) return rejected(color.message);
    const rotation = optionalNumber(params, "rotation", "The icon's rotation", {}, DEFAULT_OBJECT_STATE.rotation);
    if (!rotation.ok) return rejected(rotation.message);

    const icon: IconObject = {
      id: ctx.createId(),
      type: "icon",
      icon: params.icon,
      name: iconLabel(params.icon),
      nodes: nodes.value,
      color: color.value,
      lineWeight: LINE_WEIGHT.default,
      x: x.value,
      y: y.value,
      width: box.width,
      height: box.height,
      rotation: normalizeRotation(rotation.value),
      opacity: DEFAULT_OBJECT_STATE.opacity,
      visible: DEFAULT_OBJECT_STATE.visible,
      locked: DEFAULT_OBJECT_STATE.locked,
      fill: "transparent",
    };
    return {
      kind: "applied",
      document: { ...document, objects: [...document.objects, icon] },
      targetIds: [icon.id],
      message: "Added the icon.",
      createdObjectId: icon.id,
    };
  },
};

/** `icon.update { objectIds, color?, lineWeight? }`: icons, or the icons inside groups. */
export const iconUpdateHandler: CommandHandler = {
  parameterKeys: ["objectIds", "color", "lineWeight"],
  execute(document, params) {
    const color = params.color === undefined ? null : checkColor(params.color, "The icon color");
    const weight = params.lineWeight === undefined ? null : checkNumber(params.lineWeight, "The line weight", { min: LINE_WEIGHT.min, max: LINE_WEIGHT.max });
    return patchTargets(document, params.objectIds, {
      types: ["icon"],
      typeMessage: ["Only icons have an icon color and line weight.", "Only icons have an icon color and line weight; one of those objects isn't an icon."],
      patch: (object) => {
        if (color === null && weight === null) return { ok: false, message: "Tell me what to change on the icon." };
        if (color && !color.ok) return color;
        if (weight && !weight.ok) return weight;
        if (object.type !== "icon") return { ok: true, value: object };
        return {
          ok: true,
          value: {
            ...object,
            ...(color ? { color: color.value } : {}),
            ...(weight ? { lineWeight: Math.round(weight.value * 100) / 100 } : {}),
          },
        };
      },
      changedKeys: ["color", "lineWeight"],
      messages: {
        applied: "Updated the icon.",
        appliedMany: (count) => `Updated ${count} icons.`,
        unchanged: "The icon already looks like that.",
        unchangedMany: "Those icons already look like that.",
      },
    });
  },
};
