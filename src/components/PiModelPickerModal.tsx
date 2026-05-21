import type { AvailableModel } from "../types/piRpc";
import { SelectPickerModal } from "./PiSelectPickerModal";
import { piRpcSendRaw } from "../services/piRpc";

/**
 * Model picker — wraps SelectPickerModal for pi model selection.
 */
export function ModelPickerModal({
  models,
  sessionId,
  onClose,
}: {
  models: AvailableModel[];
  sessionId: string;
  onClose: () => void;
}) {
  return (
    <SelectPickerModal
      title="Select Model"
      items={models}
      filterPlaceholder="Filter models..."
      renderItem={(item) => {
        const m = item as AvailableModel;
        return (
          <>
            {m.provider}/{m.id}
          </>
        );
      }}
      filterMatch={(item, q) => {
        const m = item as AvailableModel;
        return (
          m.id.toLowerCase().includes(q) ||
          m.provider.toLowerCase().includes(q) ||
          `${m.provider}/${m.id}`.toLowerCase().includes(q)
        );
      }}
      onSelect={(item) => {
        const m = item as AvailableModel;
        void piRpcSendRaw(
          sessionId,
          JSON.stringify({ type: "set_model", provider: m.provider, modelId: m.id }),
        );
      }}
      onClose={onClose}
    />
  );
}
