import { setPencilColor, setPencilWidth } from "../../features/tools/tools";
import { selectPencil, useToolStore } from "../../store/toolStore";
import { PanelSection } from "../ui/PanelSection";
import { ColorField } from "./ColorField";
import { NumberField } from "./NumberField";

/** Pencil settings (shown while the Pencil tool is active and nothing is selected). UI state, not document edits. */
export function PencilSection() {
  const pencil = useToolStore(selectPencil);
  return (
    <PanelSection title="Pencil">
      <div className="space-y-3">
        <ColorField id="pencil-color" label="Color" pickerLabel="Pick the pencil color" subject="pencil" color={pencil.stroke} onCommit={setPencilColor} />
        <NumberField id="pencil-width" label="Width" subject="pencil" value={pencil.strokeWidth} onCommit={setPencilWidth} unit="px" decimals={0} />
      </div>
    </PanelSection>
  );
}
