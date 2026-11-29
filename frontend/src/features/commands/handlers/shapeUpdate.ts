import { lineBox, POLYGON_SIDES, STAR_INNER_RADIUS, STAR_POINTS } from "../../document/shapeGeometry";
import { lockedInTree, replaceObject } from "../../document/tree";
import { patchTargets } from "../patchTargets";
import { resolveTargets } from "../targets";
import type { CommandHandler, HandlerOutcome } from "../types";
import { checkNumber, LIMITS, POSITION_RULE, type Check } from "../validation";

const wholeNumber = (check: Check<number>, subject: string): Check<number> =>
  !check.ok || Number.isInteger(check.value) ? check : { ok: false, message: `${subject} must be a whole number.` };

/**
 * `shape.update { objectIds, sides?, points?, innerRadius? }`: polygon sides
 * and star points/depth, for one or more shapes in one step. Styling, so
 * allowed on locked shapes. A field a target doesn't have rejects the whole
 * command (sides on a star, points on a polygon).
 */
export const shapeUpdateHandler: CommandHandler = {
  parameterKeys: ["objectIds", "sides", "points", "innerRadius"],
  execute(document, params): HandlerOutcome {
    const sides = params.sides === undefined ? null : wholeNumber(checkNumber(params.sides, "The number of sides", POLYGON_SIDES), "The number of sides");
    const points = params.points === undefined ? null : wholeNumber(checkNumber(params.points, "The number of points", STAR_POINTS), "The number of points");
    const inner = params.innerRadius === undefined ? null : checkNumber(params.innerRadius, "The inner radius", STAR_INNER_RADIUS);
    return patchTargets(document, params.objectIds, {
      types: ["polygon", "star"],
      typeMessage: ["Only polygons and stars have these settings.", "Only polygons and stars have these settings; one of those objects isn't."],
      patch: (object) => {
        if (sides === null && points === null && inner === null) return { ok: false, message: "Tell me what to change: sides, points or inner radius." };
        for (const check of [sides, points, inner]) if (check && !check.ok) return check;
        if (object.type === "polygon") {
          if (points !== null || inner !== null) return { ok: false, message: "Only stars have points and an inner radius." };
          return { ok: true, value: { ...object, sides: (sides as { value: number }).value } };
        }
        if (object.type === "star") {
          if (sides !== null) return { ok: false, message: "Only polygons have sides." };
          return {
            ok: true,
            value: { ...object, points: points ? (points as { value: number }).value : object.points, innerRadius: inner ? (inner as { value: number }).value : object.innerRadius },
          };
        }
        return { ok: true, value: object };
      },
      changedKeys: ["sides", "points", "innerRadius"],
      messages: {
        applied: "Updated the shape.",
        appliedMany: (count) => `Updated ${count} shapes.`,
        unchanged: "The shape already looks like that.",
        unchangedMany: "Those shapes already look like that.",
      },
    });
  },
};

/**
 * `line.set_endpoints { objectId, x1, y1, x2, y2 }`: a line's two ends
 * (document px), e.g. from dragging an end handle. The engine derives the
 * line's box (length, angle, center); the thickness stays its stroke width.
 * Geometry, so locked lines reject. Same ends after rounding = no-op.
 */
export const lineSetEndpointsHandler: CommandHandler = {
  parameterKeys: ["objectId", "x1", "y1", "x2", "y2"],
  execute(document, params): HandlerOutcome {
    const reject = (message: string): HandlerOutcome => ({ kind: "rejected", message });
    if (params.objectId === undefined) return reject("Select a line first.");
    const targets = resolveTargets(document, [params.objectId]);
    if (!targets.ok) return reject(targets.message);
    const line = targets.value[0];
    if (line.type !== "line") return reject("Only lines have end points.");
    const values: number[] = [];
    for (const key of ["x1", "y1", "x2", "y2"] as const) {
      const check = checkNumber(params[key], `The line's ${key}`, POSITION_RULE);
      if (!check.ok) return reject(check.message);
      values.push(check.value);
    }
    const [x1, y1, x2, y2] = values;
    const length = Math.hypot(x2 - x1, y2 - y1);
    if (length < LIMITS.minObjectSize) return reject("A line needs two different end points.");
    if (length > LIMITS.maxDimension) return reject(`A line can't be longer than ${LIMITS.maxDimension} px.`);
    if (lockedInTree(document, line)) return reject("That object is locked.");

    const box = lineBox({ x1, y1, x2, y2 }, line.strokeWidth);
    if (box.x === line.x && box.y === line.y && box.width === line.width && box.rotation === line.rotation) {
      return { kind: "skipped", targetIds: [line.id], message: "Nothing changed." };
    }
    return {
      kind: "applied",
      document: replaceObject(document, line.id, { ...line, ...box }),
      targetIds: [line.id],
      message: "Moved the line's ends.",
    };
  },
};
