import { useState } from "react";
import { Circle, MousePointer2, Square, SquareRoundCorner, Type, type LucideIcon } from "lucide-react";
import { dispatchCommand } from "../../features/commands/dispatch";
import type { CommandResult, PublicCommand } from "../../features/commands/types";
import { IconButton } from "../ui/IconButton";

type ToolDefinition =
  | { kind: "mode"; id: "select"; label: string; icon: LucideIcon }
  | { kind: "insert"; id: "rectangle" | "rounded-rectangle" | "circle" | "text"; label: string; icon: LucideIcon; command: PublicCommand };

/** Corner radius of the Rounded rectangle preset (px). */
const ROUNDED_CORNER_RADIUS = 24;

const TOOLS: ToolDefinition[] = [
  { kind: "mode", id: "select", label: "Select", icon: MousePointer2 },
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
  { kind: "insert", id: "text", label: "Text", icon: Type, command: { operation: "text.create", parameters: {} } },
];

/**
 * Select is the only mode. Rectangle/Rounded rectangle/Circle/Text are one-click insert actions:
 * they dispatch a create command with defaults, and the engine centers the
 * object.
 */
export function CanvasToolbar() {
  const [status, setStatus] = useState<string | null>(null);

  const insert = (command: PublicCommand) => {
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
            active={tool.kind === "mode"}
            onClick={tool.kind === "insert" ? () => insert(tool.command) : undefined}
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
