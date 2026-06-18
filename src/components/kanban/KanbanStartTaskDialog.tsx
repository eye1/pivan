import { useEffect, useMemo, useState } from "react";
import type { TaskSummary } from "../../types";
import type { KanbanStartHitlGates, KanbanStartSessionOverrides } from "../../lib/kanbanScheduler";
import { piRpcGetAvailableModelsSnapshot, piRpcGetSettingsSnapshot } from "../../services/piRpc";
import type { AvailableModel } from "../../types/piRpc";
import { ModelPickerModal } from "../PiModelPickerModal";
import { formatPiModelLabel, piModelValue } from "../../lib/defaultPiModel";

const THINKING_LEVEL_FALLBACK = ["off", "minimal", "low", "medium", "high", "xhigh"];
const DEFAULT_CHOICE = "";

function uniqueThinkingLevels(value: unknown) {
  const levels = Array.isArray(value)
    ? value.filter((candidate): candidate is string => typeof candidate === "string")
    : [];
  return levels.length > 0 ? Array.from(new Set(levels)) : THINKING_LEVEL_FALLBACK;
}

export function StartTaskConfirmationDialog({
  task,
  saving,
  error,
  onCancel,
  onStart,
}: {
  task: TaskSummary;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onStart: (gates: KanbanStartHitlGates, sessionOverrides?: KanbanStartSessionOverrides) => void;
}) {
  const [qaManualSmoke, setQaManualSmoke] = useState(false);
  const [reviewPr, setReviewPr] = useState(false);
  const [modelChoice, setModelChoice] = useState(DEFAULT_CHOICE);
  const [thinkingChoice, setThinkingChoice] = useState(DEFAULT_CHOICE);
  const [models, setModels] = useState<AvailableModel[]>([]);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [thinkingLevels, setThinkingLevels] = useState<string[]>(THINKING_LEVEL_FALLBACK);
  const [loadingChoices, setLoadingChoices] = useState(true);
  const [choiceWarning, setChoiceWarning] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadChoices() {
      const warnings: string[] = [];
      const [modelsResult, settingsResult] = await Promise.allSettled([
        piRpcGetAvailableModelsSnapshot(),
        piRpcGetSettingsSnapshot(),
      ]);
      if (cancelled) return;

      if (modelsResult.status === "fulfilled") {
        setModels(modelsResult.value.models ?? []);
      } else {
        setModels([]);
        warnings.push(
          "Model choices unavailable; Start will use Pi defaults unless you leave the model override unset.",
        );
      }

      if (settingsResult.status === "fulfilled") {
        setThinkingLevels(uniqueThinkingLevels(settingsResult.value.settings?.thinkingLevels));
      } else {
        setThinkingLevels(THINKING_LEVEL_FALLBACK);
        warnings.push(
          "Thinking choices loaded from safe defaults because Pi settings were unavailable.",
        );
      }

      setChoiceWarning(warnings.length > 0 ? warnings.join(" ") : null);
      setLoadingChoices(false);
    }

    void loadChoices();
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedModel = useMemo(
    () => models.find((model) => piModelValue(model) === modelChoice) ?? null,
    [modelChoice, models],
  );

  function buildOverrides(): KanbanStartSessionOverrides | undefined {
    const overrides: KanbanStartSessionOverrides = {};
    if (selectedModel) {
      overrides.model = { provider: selectedModel.provider, id: selectedModel.id };
    }
    if (thinkingChoice) {
      overrides.thinkingLevel = thinkingChoice;
    }
    return overrides.model || overrides.thinkingLevel ? overrides : undefined;
  }

  return (
    <div className="kanban-modal-backdrop" role="presentation">
      <form
        className="kanban-transition-modal kanban-start-dialog"
        aria-label="Kanban start task confirmation"
        onSubmit={(event) => {
          event.preventDefault();
          if (saving) return;
          onStart({ qaManualSmoke, reviewPr }, buildOverrides());
        }}
      >
        <header className="kanban-transition-header">
          <div>
            <div className="section-title no-margin">Start {task.id}</div>
            <p>
              {task.slug} · {task.statusText ?? "unknown status"} · {task.progressPercent ?? 0}%
            </p>
          </div>
        </header>

        <p className="kanban-detail-lede">
          Start one visible Pi RPC session from the canonical task files. By default no HITL gates
          are selected, so the run may complete end-to-end when policy allows. Select a gate only
          when this run must stop for operator confirmation.
        </p>

        <fieldset className="kanban-pushback-fields kanban-start-overrides">
          <legend>Optional Pi session overrides</legend>
          <label>
            <span>Model</span>
            <span className="kanban-start-model-picker-row">
              <button
                type="button"
                className="secondary-button compact-button"
                onClick={() => setModelPickerOpen(true)}
                disabled={saving || models.length === 0}
                aria-label="Choose model override"
              >
                {selectedModel
                  ? formatPiModelLabel(selectedModel)
                  : "Use Pi default/configured model"}
              </button>
              {selectedModel ? (
                <button
                  type="button"
                  className="secondary-button compact-button"
                  onClick={() => setModelChoice(DEFAULT_CHOICE)}
                  disabled={saving}
                >
                  Clear
                </button>
              ) : null}
            </span>
            <small>
              {models.length > 0
                ? "Optional per-run override. Leave unset to use App Settings default or Pi default."
                : "Model override unavailable; Pi default will be used."}
            </small>
          </label>
          <label>
            <span>Thinking</span>
            <select
              value={thinkingChoice}
              onChange={(event) => setThinkingChoice(event.target.value)}
              disabled={saving}
            >
              <option value={DEFAULT_CHOICE}>Use Pi default/configured thinking</option>
              {thinkingLevels.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </select>
            <small>Applied only to this Kanban Start session before the task prompt.</small>
          </label>
          <p className="kanban-start-override-note" role="status">
            {loadingChoices
              ? "Loading Pi model/thinking choices…"
              : "No override is selected by default."}
          </p>
          {choiceWarning ? <p className="kanban-start-override-warning">{choiceWarning}</p> : null}
        </fieldset>

        <fieldset className="kanban-pushback-fields kanban-hitl-gates">
          <legend>Human-in-the-loop gates</legend>
          <label>
            <input
              type="checkbox"
              checked={qaManualSmoke}
              onChange={(event) => setQaManualSmoke(event.target.checked)}
            />
            <span>QA manual smoke confirmation</span>
            <small>Stop after validation and agent/app smoke, before Review/PR.</small>
          </label>
          <label>
            <input
              type="checkbox"
              checked={reviewPr}
              onChange={(event) => setReviewPr(event.target.checked)}
            />
            <span>Review/PR approval before merge</span>
            <small>Open/update PR and wait for green CI, then stop before merge.</small>
          </label>
        </fieldset>

        {error ? <div className="kanban-transition-error">{error}</div> : null}

        {modelPickerOpen ? (
          <ModelPickerModal
            title="Choose Kanban Start Model"
            models={models}
            onSelectModel={(model) => setModelChoice(piModelValue(model))}
            onClose={() => setModelPickerOpen(false)}
          />
        ) : null}

        <div className="kanban-transition-actions modal-actions">
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={onCancel}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="secondary-button compact-button active-toggle"
            disabled={saving}
          >
            {saving ? "Starting…" : "Start task"}
          </button>
        </div>
      </form>
    </div>
  );
}
