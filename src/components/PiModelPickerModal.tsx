import type { AvailableModel } from "../types/piRpc";
import { SelectPickerModal } from "./PiSelectPickerModal";
import { piRpcSendRaw } from "../services/piRpc";
import {
  formatPiModelLabel,
  piModelFilterMatch,
} from "../features/session-launch/adapters/defaultModel";

/**
 * Model picker — wraps SelectPickerModal for pi model selection.
 */
export function ModelPickerModal({
  models,
  sessionId,
  title = "Select Model",
  onSelectModel,
  onClose,
}: {
  models: AvailableModel[];
  sessionId?: string;
  title?: string;
  onSelectModel?: (model: AvailableModel) => void;
  onClose: () => void;
}) {
  return (
    <SelectPickerModal
      title={title}
      items={models}
      filterPlaceholder="Filter models..."
      renderItem={(item) => {
        const m = item as AvailableModel;
        return <>{formatPiModelLabel(m)}</>;
      }}
      filterMatch={(item, q) => piModelFilterMatch(item as AvailableModel, q)}
      onSelect={(item) => {
        const m = item as AvailableModel;
        if (onSelectModel) {
          onSelectModel(m);
          return;
        }
        if (sessionId) {
          void piRpcSendRaw(
            sessionId,
            JSON.stringify({ type: "set_model", provider: m.provider, modelId: m.id }),
          );
        }
      }}
      onClose={onClose}
    />
  );
}
