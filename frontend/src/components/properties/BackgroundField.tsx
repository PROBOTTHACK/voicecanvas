import { dispatchCommand } from "../../features/commands/dispatch";
import type { CommandResult } from "../../features/commands/types";
import { ColorField } from "./ColorField";

function setBackground(color: string): CommandResult {
  return dispatchCommand({
    command: { operation: "document.set_background", parameters: { color } },
    origin: "ui",
  });
}

/** Document background editor; commits via `document.set_background`. */
export function BackgroundField({ color }: { color: string }) {
  return (
    <ColorField
      id="background-hex"
      label="Background"
      pickerLabel="Pick background color"
      subject="document"
      color={color}
      onCommit={setBackground}
    />
  );
}
