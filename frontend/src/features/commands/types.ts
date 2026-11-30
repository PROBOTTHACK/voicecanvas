import type { CanvasDocument } from "../../types/document";

/** Where a command came from. Carried unchanged into results and history. */
export type CommandOrigin = "ui" | "canvas" | "voice";

// ---------------------------------------------------------------------------
// Public commands — the only operations UI (and, later, voice) may request.
// ---------------------------------------------------------------------------

export interface ShapeCreateParams {
  shape: "rectangle" | "circle" | "triangle" | "polygon" | "star" | "line" | "path";
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  opacity?: number;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  strokeStyle?: "solid" | "dashed" | "dotted";
  /** Rectangles only. */
  cornerRadius?: number;
  /** Polygons only (3-12). */
  sides?: number;
  /** Stars only: points (3-12) and inner radius (0.1-0.9 of the outer). */
  points?: number;
  innerRadius?: number;
  /** Drawings ("path") only: the drawn points in document px (2-5000), simplified by the engine. */
  vertices?: [number, number][];
  /** Lines only: end points (document px). Lines take no x/y/width/height/rotation/fill. */
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
}

export interface TextCreateParams {
  text?: string;
  x?: number;
  y?: number;
  width?: number;
  rotation?: number;
  opacity?: number;
  fill?: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: string | number;
  fontStyle?: "normal" | "italic";
  textAlign?: "left" | "center" | "right" | "justify";
  lineHeight?: number;
  letterSpacing?: number;
  underline?: boolean;
  linethrough?: boolean;
}

export interface DocumentSetBackgroundParams {
  color: string;
}

export type ShapeCreateCommand = { operation: "shape.create"; parameters: ShapeCreateParams };
export type TextCreateCommand = { operation: "text.create"; parameters: TextCreateParams };
export type DocumentSetBackgroundCommand = {
  operation: "document.set_background";
  parameters: DocumentSetBackgroundParams;
};

/** Page size in px (whole numbers, 16–10000); content stays centered, scaled to fit when `scaleContent`. */
export interface DocumentResizeParams {
  width: number;
  height: number;
  scaleContent?: boolean;
}
export type DocumentResizeCommand = { operation: "document.resize"; parameters: DocumentResizeParams };

export interface ObjectMoveParams {
  /** Objects to move together (relative positions are preserved). */
  objectIds: string[];
  /** Translation in document pixels. */
  dx: number;
  dy: number;
}

export type ObjectMoveCommand = { operation: "object.move"; parameters: ObjectMoveParams };

export interface ObjectResizeParams {
  /** A single object (group resize is not supported). */
  objectId: string;
  /** New top-left of the UNROTATED box, document pixels. */
  x: number;
  y: number;
  width: number;
  /** Required for shapes; must be omitted for text (height follows its content). */
  height?: number;
}

export interface ObjectRotateParams {
  /** A single object (group rotation is not supported). */
  objectId: string;
  /** Absolute clockwise degrees about the object's center. */
  rotation: number;
}

export interface ObjectDeleteParams {
  /** Objects to delete together (one atomic, undoable step). */
  objectIds: string[];
}

export interface ObjectChangeFillParams {
  /** Objects to recolor together (one atomic, undoable step). */
  objectIds: string[];
  /** Hex color (#RGB or #RRGGBB); stored as uppercase #RRGGBB. */
  fill: string;
}

export interface TextUpdateParams {
  /** A single text object. */
  objectId: string;
  /** New content (non-blank; an emptied text box is deleted instead). */
  text: string;
}

export interface TextChangeFormatParams {
  /** Text objects to format together (one atomic, undoable step). */
  objectIds: string[];
  /** Only the given fields change (at least one). */
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: string | number;
  fontStyle?: "normal" | "italic";
  underline?: boolean;
  linethrough?: boolean;
  textAlign?: "left" | "center" | "right" | "justify";
  lineHeight?: number;
  letterSpacing?: number;
}

export interface ObjectChangeStrokeParams {
  /** Rectangles and circles. */
  objectIds: string[];
  /** Hex color, or null to remove the stroke. */
  stroke?: string | null;
  strokeWidth?: number;
  strokeStyle?: "solid" | "dashed" | "dotted";
}
export interface ObjectChangeOpacityParams {
  objectIds: string[];
  /** 0 (transparent) to 1 (opaque). */
  opacity: number;
}
export interface ObjectChangeCornerRadiusParams {
  /** Rectangles. */
  objectIds: string[];
  /** Px; clamped to half each rectangle's smaller side. */
  cornerRadius: number;
}
export interface ObjectFlipParams {
  objectIds: string[];
  axis: "horizontal" | "vertical";
}

export type ObjectChangeStrokeCommand = { operation: "object.change_stroke"; parameters: ObjectChangeStrokeParams };
export type ObjectChangeOpacityCommand = { operation: "object.change_opacity"; parameters: ObjectChangeOpacityParams };
export type ObjectChangeCornerRadiusCommand = { operation: "object.change_corner_radius"; parameters: ObjectChangeCornerRadiusParams };
export type ObjectFlipCommand = { operation: "object.flip"; parameters: ObjectFlipParams };
export interface ObjectSetLockedParams {
  objectIds: string[];
  locked: boolean;
}
export interface ObjectSetVisibleParams {
  objectIds: string[];
  visible: boolean;
}
export interface LayerOrderParams {
  objectIds: string[];
}
export interface LayerMoveToParams {
  objectId: string;
  /** Final position in the layer order, 0 = bottom. */
  index: number;
}
export interface LayoutAlignParams {
  /** Several: align to their combined bounds; one: align to the page. */
  objectIds: string[];
  align: "left" | "center" | "right" | "top" | "middle" | "bottom";
}
export interface LayoutDistributeParams {
  /** Three or more. */
  objectIds: string[];
  axis: "horizontal" | "vertical";
}

export type ObjectSetLockedCommand = { operation: "object.set_locked"; parameters: ObjectSetLockedParams };
export type ObjectSetVisibleCommand = { operation: "object.set_visible"; parameters: ObjectSetVisibleParams };
export type LayerOrderCommand = {
  operation: "layer.bring_to_front" | "layer.send_to_back" | "layer.move_forward" | "layer.move_backward";
  parameters: LayerOrderParams;
};
export type LayerMoveToCommand = { operation: "layer.move_to"; parameters: LayerMoveToParams };
export type LayoutAlignCommand = { operation: "layout.align"; parameters: LayoutAlignParams };
export type LayoutDistributeCommand = { operation: "layout.distribute"; parameters: LayoutDistributeParams };
export interface LayoutPositionParams {
  objectIds: string[];
  /** A place on the page (an edge sets one axis; corners and "center" both). */
  anchor?: "left" | "right" | "top" | "bottom" | "center" | "center_x" | "center_y" | "top_left" | "top_right" | "bottom_left" | "bottom_right";
  /** Or next to another object (only the perpendicular axis changes, unless `align`). */
  relativeTo?: { objectId: string; side: "above" | "below" | "left_of" | "right_of"; gap?: number; align?: "start" | "center" | "end" };
  /** Distance from the page edge for an anchor (px, default 0). */
  margin?: number;
}
export type LayoutPositionCommand = { operation: "layout.position"; parameters: LayoutPositionParams };
export interface ShapeUpdateParams {
  /** Polygons (sides) and stars (points, innerRadius). */
  objectIds: string[];
  sides?: number;
  points?: number;
  innerRadius?: number;
}
export interface LineSetEndpointsParams {
  objectId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Scale several objects as one about a fixed point (document px); factors > 0. */
export interface SelectionScaleParams {
  objectIds: string[];
  sx: number;
  /** Defaults to `sx` (proportional). */
  sy?: number;
  originX: number;
  originY: number;
}
/** Rotate several objects as one by `angle` degrees clockwise about (cx, cy), by default their combined center. */
export interface SelectionRotateParams {
  objectIds: string[];
  angle: number;
  cx?: number;
  cy?: number;
}
/** Mirror several objects as one across their combined center. */
export interface SelectionFlipParams {
  objectIds: string[];
  axis: "horizontal" | "vertical";
}

/** Group two or more objects that share a parent. */
export interface GroupCreateParams {
  objectIds: string[];
}
/** Dissolve groups; their children take their place. */
export interface GroupUngroupParams {
  objectIds: string[];
}
/** Rename the project (non-empty, trimmed, at most 100 characters). */
export interface DocumentRenameParams {
  name: string;
}
/** Rename an object or group; an empty name restores the automatic label. */
export interface ObjectRenameParams {
  objectId: string;
  name: string;
}
/** An uploaded image as sent by the editor (the engine assigns its ID). */
export interface ImageAssetParams {
  name: string;
  mime: string;
  dataUrl: string;
  width: number;
  height: number;
}
/** Add an image: a new upload (`asset`) or an existing one (`assetId`); placement defaults to fitted and centered. */
export interface ImageCreateParams {
  asset?: ImageAssetParams;
  assetId?: string;
  x?: number;
  y?: number;
  cx?: number;
  cy?: number;
  width?: number;
  height?: number;
  rotation?: number;
}
export interface AssetDeleteParams {
  assetId: string;
}
/** Show only part of an image (source px), or the whole image again (`null`). */
export interface ImageCropParams {
  objectId: string;
  crop: { x: number; y: number; width: number; height: number } | null;
}
/** Add a library icon (its drawing in the 24-unit grid); placement defaults to 20% of the page, centered. */
export interface IconCreateParams {
  icon: string;
  nodes: unknown[];
  x?: number;
  y?: number;
  cx?: number;
  cy?: number;
  size?: number;
  color?: string;
  rotation?: number;
}
/** Restyle icons (or the icons inside groups). */
export interface IconUpdateParams {
  objectIds: string[];
  color?: string;
  lineWeight?: number;
}
export type IconCreateCommand = { operation: "icon.create"; parameters: IconCreateParams };
export type IconUpdateCommand = { operation: "icon.update"; parameters: IconUpdateParams };
export type ImageCropCommand = { operation: "image.crop"; parameters: ImageCropParams };
export type ImageCreateCommand = { operation: "image.create"; parameters: ImageCreateParams };
export type AssetDeleteCommand = { operation: "asset.delete"; parameters: AssetDeleteParams };

export type DocumentRenameCommand = { operation: "document.rename"; parameters: DocumentRenameParams };
export type ObjectRenameCommand = { operation: "object.rename"; parameters: ObjectRenameParams };

export type GroupCreateCommand = { operation: "group.create"; parameters: GroupCreateParams };
export type GroupUngroupCommand = { operation: "group.ungroup"; parameters: GroupUngroupParams };

export type SelectionScaleCommand = { operation: "selection.scale"; parameters: SelectionScaleParams };
export type SelectionRotateCommand = { operation: "selection.rotate"; parameters: SelectionRotateParams };
export type SelectionFlipCommand = { operation: "selection.flip"; parameters: SelectionFlipParams };
export type ShapeUpdateCommand = { operation: "shape.update"; parameters: ShapeUpdateParams };
export type LineSetEndpointsCommand = { operation: "line.set_endpoints"; parameters: LineSetEndpointsParams };
export type TextChangeFormatCommand = { operation: "text.change_format"; parameters: TextChangeFormatParams };
export type TextUpdateCommand = { operation: "text.update"; parameters: TextUpdateParams };
export type ObjectDeleteCommand = { operation: "object.delete"; parameters: ObjectDeleteParams };
export type ObjectChangeFillCommand = { operation: "object.change_fill"; parameters: ObjectChangeFillParams };
export type ObjectResizeCommand = { operation: "object.resize"; parameters: ObjectResizeParams };
export type ObjectRotateCommand = { operation: "object.rotate"; parameters: ObjectRotateParams };

export type PublicCommand =
  | ShapeCreateCommand
  | TextCreateCommand
  | DocumentSetBackgroundCommand
  | DocumentResizeCommand
  | ObjectMoveCommand
  | ObjectResizeCommand
  | ObjectRotateCommand
  | ObjectDeleteCommand
  | ObjectChangeFillCommand
  | TextUpdateCommand
  | TextChangeFormatCommand
  | ObjectChangeStrokeCommand
  | ObjectChangeOpacityCommand
  | ObjectChangeCornerRadiusCommand
  | ObjectFlipCommand
  | ObjectSetLockedCommand
  | ObjectSetVisibleCommand
  | LayerOrderCommand
  | LayerMoveToCommand
  | LayoutAlignCommand
  | LayoutDistributeCommand
  | LayoutPositionCommand
  | ShapeUpdateCommand
  | LineSetEndpointsCommand
  | SelectionScaleCommand
  | SelectionRotateCommand
  | SelectionFlipCommand
  | GroupCreateCommand
  | GroupUngroupCommand
  | DocumentRenameCommand
  | ObjectRenameCommand
  | ImageCreateCommand
  | ImageCropCommand
  | AssetDeleteCommand
  | IconCreateCommand
  | IconUpdateCommand;
export type PublicOperation = PublicCommand["operation"];

// ---------------------------------------------------------------------------
// Internal commands — trusted, renderer-originated. Never part of the public
// registry or any AI allowlist; dispatched only via `dispatchInternal`.
// ---------------------------------------------------------------------------

/** Every internal command states which document state it was derived from. */
export interface InternalCommandBasis {
  /** `documentRevision` the measurement was taken against. */
  basedOnRevision: number;
  /** History head operation at measurement time (null = no history). */
  sourceOperationId: string | null;
}

export interface TextMeasurement {
  objectId: string;
  /** Rendered box width. Only ever grows the model width (long words). */
  width: number;
  height: number;
  /** `textLayoutKey()` of the object as it was measured. */
  layoutKey: string;
}

export interface TextSyncLayoutParams extends InternalCommandBasis {
  measurements: TextMeasurement[];
}

export type TextSyncLayoutCommand = { operation: "text.sync_layout"; parameters: TextSyncLayoutParams };

export type InternalCommand = TextSyncLayoutCommand;
export type InternalOperation = InternalCommand["operation"];

export type ExecutableCommand = PublicCommand | InternalCommand;

// ---------------------------------------------------------------------------
// Requests and results
// ---------------------------------------------------------------------------

export interface CommandRequest<C extends ExecutableCommand> {
  command: C;
  origin: CommandOrigin;
  /** Generated by the dispatcher when omitted. */
  operationId?: string;
}

interface CommandResultBase {
  operationId: string;
  /** Raw operation name as requested (may be unknown/invalid on rejection). */
  operation: string;
  origin: CommandOrigin;
  /** User-facing, human-readable message. */
  message: string;
}

export type CommandResult =
  | (CommandResultBase & { status: "success"; targetIds: string[] })
  | (CommandResultBase & { status: "skipped"; targetIds: string[] })
  | (CommandResultBase & { status: "rejected"; targetIds: [] })
  | (CommandResultBase & { status: "failed"; targetIds: [] });

export type CommandStatus = CommandResult["status"];

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

export interface EngineContext {
  createId: () => string;
  now: () => string;
}

export type HandlerOutcome =
  | {
      kind: "applied";
      document: CanvasDocument;
      targetIds: string[];
      message: string;
      createdObjectId?: string;
      /** The selection afterwards (normalized by the dispatcher); unchanged when omitted. */
      selection?: string[];
    }
  | { kind: "skipped"; targetIds: string[]; message: string }
  | { kind: "rejected"; message: string };

export interface CommandHandler {
  /** Allowed keys in `parameters`; anything else is rejected by the engine. */
  parameterKeys: readonly string[];
  /** Validates `parameters` (untrusted) and applies the change immutably. */
  execute(document: CanvasDocument, parameters: Record<string, unknown>, ctx: EngineContext): HandlerOutcome;
}
