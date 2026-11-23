import { useState } from "react";
import { Circle, MousePointer2, Square, Type, type LucideIcon } from "lucide-react";
import { dispatchCommand } from "../../features/commands/dispatch";
import type { ShapeCreateParams } from "../../features/commands/types";
import { IconButton } from "../ui/IconButton";

type ToolDefinition =
  | { kind: "mode"; id: "select"; label: string; icon: LucideIcon }
  | { kind: "insert-shape"; id: ShapeCreateParams["shape"]; label: string; icon: LucideIcon }
  | { kind: "disabled"; id: "text"; label: string; icon: LucideIcon };

const TOOLS: ToolDefinition[] = [
  { kind: "mode", id: "select", label: "Select", icon: MousePointer2 },
  { kind: "insert-shape", id: "rectangle", label: "Rectangle", icon: Square },
  { kind: "insert-shape", id: "circle", label: "Circle", icon: Circle },
  { kind: "disabled", id: "text", label: "Text", icon: Type }, // enabled in M4
];

/**
 * Select is the only mode. Shape buttons are one-click insert actions: they
 * dispatch `shape.create` with defaults, and the engine centers the shape.
 */
export function CanvasToolbar() {
  const [status, setStatus] = useState<string | null>(null);

  const insertShape = (shape: ShapeCreateParams["shape"]) => {
    const result = dispatchCommand({ command: { operation: "shape.create", parameters: { shape } }, origin: "ui" });
    setStatus(result.status === "success" ? null : result.message);
  };

  return (
    <>
      <div role="toolbar" aria-label="Tools" className="grid grid-cols-4 gap-1">
        {TOOLS.map((tool) => (
          <IconButton
            key={tool.id}
            icon={tool.icon}
            label={tool.label}
            active={tool.kind === "mode"}
            disabled={tool.kind === "disabled"}
            onClick={tool.kind === "insert-shape" ? () => insertShape(tool.id) : undefined}
            className="w-full"
          />
        ))}
      </div>
      <p role="status" className="mt-2 text-xs leading-snug text-danger empty:hidden">
        {status}
      </p>
    </>
  );
}
