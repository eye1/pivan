import type { AvailableModel } from "../../../types/piRpc";
import { SelectPickerModal } from "./PiSelectPickerModal";
import { piRpcSendRaw } from "../../../services/piRpc";
import {
  formatPiModelLabel,
  piModelFilterMatch,
  piModelGroup,
  piModelRouteLabel,
  piModelsSubscriptionFirst,
  piModelValue,
} from "../../../shared/piModel";

/**
 * Model picker — wraps SelectPickerModal for pi model selection.
 */
export function ModelPickerModal({
  models,
  sessionId,
  title = "Select Model",
  onSelectModel,
  onClose,
  loading = false,
  cached = false,
  warning,
  onRefresh,
}: {
  models: AvailableModel[];
  sessionId?: string;
  title?: string;
  onSelectModel?: (model: AvailableModel) => void;
  onClose: () => void;
  loading?: boolean;
  cached?: boolean;
  warning?: string | null;
  onRefresh?: () => void;
}) {
  return (
    <SelectPickerModal
      title={title}
      items={piModelsSubscriptionFirst(models)}
      filterPlaceholder="Filter models..."
      getItemKey={(item) => piModelValue(item as AvailableModel)}
      getGroup={(item) => piModelGroup(item as AvailableModel)}
      emptyMessage={loading ? "Preparing model choices…" : "No verified model choices available."}
      status={
        loading || cached || warning || onRefresh ? (
          <>
            {loading
              ? cached
                ? "Refreshing choices… Showing previous results. "
                : "Preparing choices… Available rows can be used now. "
              : cached
                ? "Previous choices retained. "
                : null}
            {warning ? <span>{warning} </span> : null}
            {onRefresh ? (
              <button
                type="button"
                className="secondary-button compact-button"
                disabled={loading}
                onClick={onRefresh}
              >
                Refresh choices
              </button>
            ) : null}
          </>
        ) : undefined
      }
      renderItem={(item) => {
        const m = item as AvailableModel;
        return (
          <span>
            <strong className="pi-model-route-label">{piModelRouteLabel(m)}</strong>
            <br />
            <span>{formatPiModelLabel(m)}</span>
          </span>
        );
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
