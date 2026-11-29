import { useState } from "react";
import { Circle, Hexagon, Magnet, MousePointer2, Pencil, Slash, Square, SquareRoundCorner, Star, Triangle, Type, type LucideIcon } from "lucide-react";
import { dispatchCommand } from "../../features/commands/dispatch";
import type { CommandResult, PublicCommand } from "../../features/commands/types";
import { setSnapping, setTool } from "../../features/tools/tools";
import { selectSnapping, selectTool, useToolStore, type Tool } from "../../store/toolStore";
import { IconButton } from "../ui/IconButton";

type ToolDefinition =
  | { kind: "mode"; id: Tool; label: string; icon: LucideIcon; shortcut: string }
  | { kind: "insert"; id: "rectangle" | "rounded-rectangle" | "circle" | "triangle" | "polygon" | "star" | "line" | "text"; label: string; icon: LucideIcon; command: PublicCommand };

/** Corner radius of the Rounded rectangle preset (px). */
const ROUNDED_CORNER_RADIUS = 24;

const TOOLS: ToolDefinition[] = [
  { kind: "mode", id: "select", label: "Select", icon: MousePointer2, shortcut: "V" },
  { kind: "mode", id: "pencil", label: "Pencil", icon: Pencil, shortcut: "P" },
  {
    kind: "insert",
    id: "rectangle",
    label: "Rectangle",
    icon: Square,
    command: { operation: "shape.create", parameters: { shape: "rectangle" } },
  },
  {
    kind: "insert",
    id: "rounded-rectangle",
    label: "Rounded rectangle",
    icon: SquareRoundCorner,
    command: { operation: "shape.create", parameters: { shape: "rectangle", cornerRadius: ROUNDED_CORNER_RADIUS } },
  },
  {
    kind: "insert",
    id: "circle",
    label: "Circle",
    icon: Circle,
    command: { operation: "shape.create", parameters: { shape: "circle" } },
  },
  { kind: "insert", id: "triangle", label: "Triangle", icon: Triangle, command: { operation: "shape.create", parameters: { shape: "triangle" } } },
  { kind: "insert", id: "polygon", label: "Polygon", icon: Hexagon, command: { operation: "shape.create", parameters: { shape: "polygon" } } },
  { kind: "insert", id: "star", label: "Star", icon: Star, command: { operation: "shape.create", parameters: { shape: "star" } } },
  { kind: "insert", id: "line", label: "Line", icon: Slash, command: { operation: "shape.create", parameters: { shape: "line" } } },
  { kind: "insert", id: "text", label: "Text", icon: Type, command: { operation: "text.create", parameters: {} } },
];

/**
 * Modes: Select and Pencil (draw freehand; see `usePencil`). Every shape and
 * Text is a one-click insert action: they dispatch a create command with
 * defaults, and the engine centers the object. Inserting returns to Select.
 * The Snap toggle turns snapping to the page and other objects on or off
 * (UI state; Alt skips it for one gesture).
 */
export function CanvasToolbar() {
  const [status, setStatus] = useState<string | null>(null);

  const current = useToolStore(selectTool);
  const snapping = useToolStore(selectSnapping);

  const insert = (command: PublicCommand) => {
    setTool("select");
    const result: CommandResult = dispatchCommand({ command, origin: "ui" });
    setStatus(result.status === "success" ? null : result.message);
  };

  return (
    <>
      <div role="toolbar" aria-label="Tools" className="grid grid-cols-5 gap-1">
        {TOOLS.map((tool) => (
          <IconButton
            key={tool.id}
            icon={tool.icon}
            label={tool.label}
            title={tool.kind === "mode" ? `${tool.label} (${tool.shortcut})` : undefined}
            active={tool.kind === "mode" && tool.id === current}
            onClick={tool.kind === "insert" ? () => insert(tool.command) : () => setTool(tool.id)}
            className="w-full"
          />
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2 border-t border-line pt-2">
        <IconButton
          icon={Magnet}
          label="Snap to objects"
          title={snapping ? "Snapping on (hold Alt while dragging to skip it)" : "Snapping off"}
          active={snapping}
          aria-pressed={snapping}
          onClick={() => setSnapping(!snapping)}
          size="sm"
        />
        <span className="text-xs text-muted">Snap {snapping ? "on" : "off"}</span>
      </div>
      <p role="status" className="mt-2 text-xs leading-snug text-danger empty:hidden">
        {status}
      </p>
    </>
  );
}
