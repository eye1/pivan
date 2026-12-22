import { useEffect, useState } from "react";
import type { AvailableModel } from "../../../types/piRpc";
import { SelectPickerModal } from "./PiSelectPickerModal";
import { piRpcSendRaw } from "../../../services/piRpc";
import { readRecentTaskModels } from "../../../services/workspace";
import {
  formatPiModelLabel,
  piModelFilterMatch,
  piModelGroup,
  piModelRouteLabel,
  piModelsSubscriptionFirst,
  piModelValue,
} from "../../../shared/piModel";

type RecentChoices =
  | { state: "all" | "loading" | "unavailable" }
  | { state: "ready"; refs: Set<string>; complete: boolean };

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
  const [recent, setRecent] = useState<RecentChoices>({ state: "all" });
  const recentLoading = recent.state === "loading";
  useEffect(() => {
    if (!recentLoading) return;
    let active = true;
    void readRecentTaskModels().then(
      (result) => {
        if (!active) return;
        setRecent(
          result
            ? { state: "ready", refs: new Set(result.refs), complete: result.complete }
            : { state: "unavailable" },
        );
      },
      () => {
        if (active) setRecent({ state: "unavailable" });
      },
    );
    return () => {
      active = false;
    };
  }, [recentLoading]);

  const all = recent.state === "all";
  const items = piModelsSubscriptionFirst(
    all
      ? models
      : recent.state === "ready"
        ? models.filter(
            (model) => !model.provider.includes("/") && recent.refs.has(formatPiModelLabel(model)),
          )
        : [],
  );
  let emptyMessage = loading ? "Preparing model choices…" : "No verified model choices available.";
  if (recentLoading) {
    emptyMessage = "Reading recent models…";
  } else if (recent.state === "unavailable") {
    emptyMessage = "Recent models are unavailable.";
  } else if (recent.state === "ready" && (!loading || recent.refs.size === 0)) {
    if (!recent.complete) emptyMessage = "No confirmed recent models are available.";
    else if (recent.refs.size === 0)
      emptyMessage = "No models were used on tasks in the last 7 days.";
    else emptyMessage = "No available models match task use in the last 7 days.";
  }

  return (
    <SelectPickerModal
      title={title}
      items={items}
      filterPlaceholder="Filter models..."
      getItemKey={(item) => piModelValue(item as AvailableModel)}
      getGroup={(item) => piModelGroup(item as AvailableModel)}
      emptyMessage={emptyMessage}
      status={
        loading || cached || warning || (recent.state === "ready" && !recent.complete) ? (
          <>
            {loading
              ? cached
                ? "Refreshing choices… Showing previous results. "
                : "Preparing choices… Available rows can be used now. "
              : cached
                ? "Previous choices retained. "
                : null}
            {warning ? <span>{warning} </span> : null}
            {recent.state === "ready" && !recent.complete
              ? "Some task records are refreshing. Recent models may be incomplete."
              : null}
          </>
        ) : undefined
      }
      controls={
        <>
          <button
            type="button"
            className="secondary-button compact-button pi-model-recent"
            aria-pressed={!all}
            title="Show models used on workspace tasks in the last 7 days"
            onClick={() => setRecent({ state: all ? "loading" : "all" })}
          >
            <span className="pi-model-recent-mark" aria-hidden="true">
              {all ? null : "✓"}
            </span>
            Recent
          </button>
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
