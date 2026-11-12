import { forwardRef, useEffect, useId, useImperativeHandle, useMemo, useState } from "react";
import { piRpcGetAvailableModelsSnapshot } from "../../../services/piRpc";
import type { AvailableModel } from "../../../types/piRpc";
import { ModelPickerModal } from "./PiModelPickerModal";
import { ThinkingLevelPickerModal } from "./ThinkingLevelPickerModal";
import { formatPiModelLabel, piModelValue } from "../../../shared/piModel";
import { getModelThinkingLevelPreview } from "../../../lib/piThinkingCapabilities";
import type { PiSessionOverrides } from "../../../lib/piSessionOverrides";

export type { PiSessionOverrides } from "../../../lib/piSessionOverrides";

/**
 * Imperative handle so parent dialogs can read the currently-selected overrides
 * at submit time without lifting the choice state out of the fieldset. The
 * fieldset owns its own loading/choice state (A14: user-driven UI intent).
 */
export interface PiSessionOverridesFieldsetHandle {
  buildOverrides: () => PiSessionOverrides | undefined;
}

const DEFAULT_CHOICE = "";
// UI preferences only. Launch must verify these against the active model.
const UNVERIFIED_THINKING_PREFERENCES = ["off", "minimal", "low", "medium", "high", "xhigh"];

/**
 * Compact, shared fieldset for optional per-session Pi model + thinking-level
 * overrides. Defaults to no override selected (Pi/App Settings default applies).
 * Load failures are non-blocking: a concise warning is shown and the operator
 * can still proceed with defaults.
 */
export const PiSessionOverridesFieldset = forwardRef<
  PiSessionOverridesFieldsetHandle,
  {
    disabled?: boolean;
    legend?: string;
    modelPickerTitle?: string;
    thinkingPickerTitle?: string;
    className?: string;
    onPickerOpenChange?: (open: boolean) => void;
  }
>(function PiSessionOverridesFieldset(
  {
    disabled,
    legend = "Optional AI session overrides",
    modelPickerTitle = "Choose model",
    thinkingPickerTitle = "Choose thinking level",
    className,
    onPickerOpenChange,
  },
  ref,
) {
  const [modelChoice, setModelChoice] = useState(DEFAULT_CHOICE);
  const [thinkingChoice, setThinkingChoice] = useState(DEFAULT_CHOICE);
  const [models, setModels] = useState<AvailableModel[]>([]);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [thinkingPickerOpen, setThinkingPickerOpen] = useState(false);
  const [loadingChoices, setLoadingChoices] = useState(true);
  const [choiceWarning, setChoiceWarning] = useState<string | null>(null);

  const pickerOpen = modelPickerOpen || thinkingPickerOpen;
  useEffect(() => {
    onPickerOpenChange?.(pickerOpen);
    return () => onPickerOpenChange?.(false);
  }, [onPickerOpenChange, pickerOpen]);

  useEffect(() => {
    if (disabled) {
      setModelPickerOpen(false);
      setThinkingPickerOpen(false);
    }
  }, [disabled]);

  useEffect(() => {
    let cancelled = false;

    async function loadChoices() {
      const warnings: string[] = [];
      const modelsResult = await Promise.resolve(piRpcGetAvailableModelsSnapshot()).then(
        (value) => ({ status: "fulfilled" as const, value }),
        (reason) => ({ status: "rejected" as const, reason }),
      );
      if (cancelled) return;

      if (modelsResult.status === "fulfilled") {
        setModels(modelsResult.value?.models ?? []);
        if (modelsResult.value?.claudeCodeError) warnings.push(modelsResult.value.claudeCodeError);
      } else {
        setModels([]);
        warnings.push(
          "Model choices unavailable; the session will use the App Settings default or Pi default unless you leave the model override unset.",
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

  const modelHelpId = useId();
  const thinkingHelpId = useId();

  const selectedModel = useMemo(
    () => models.find((model) => piModelValue(model) === modelChoice) ?? null,
    [modelChoice, models],
  );
  const thinkingPreview = useMemo(
    () => getModelThinkingLevelPreview(selectedModel),
    [selectedModel],
  );

  const thinkingLevels = selectedModel
    ? thinkingPreview.exact
      ? thinkingPreview.levels
      : UNVERIFIED_THINKING_PREFERENCES
    : [];

  useImperativeHandle(
    ref,
    () => ({
      buildOverrides: () => {
        const overrides: PiSessionOverrides = {};
        if (selectedModel) {
          overrides.model = { provider: selectedModel.provider, id: selectedModel.id };
        }
        if (thinkingChoice) {
          overrides.thinkingLevel = thinkingChoice;
        }
        return overrides.model || overrides.thinkingLevel ? overrides : undefined;
      },
    }),
    [selectedModel, thinkingChoice],
  );

  const fieldsetClassName = ["kanban-pushback-fields", "kanban-start-overrides", className]
    .filter(Boolean)
    .join(" ");

  return (
    <fieldset className={fieldsetClassName} disabled={disabled}>
      <legend>{legend}</legend>
      <div className="kanban-start-override-field">
        <span className="kanban-start-override-label">Model</span>
        <span className="kanban-start-override-picker-row">
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => setModelPickerOpen(true)}
            disabled={disabled || models.length === 0}
            aria-label="Choose model override"
            aria-describedby={modelHelpId}
          >
            {selectedModel ? formatPiModelLabel(selectedModel) : "Use Pi default/configured model"}
          </button>
          {selectedModel ? (
            <button
              type="button"
              className="secondary-button compact-button"
              onClick={() => {
                setModelChoice(DEFAULT_CHOICE);
                setThinkingChoice(DEFAULT_CHOICE);
              }}
              disabled={disabled}
            >
              Clear
            </button>
          ) : null}
        </span>
        <small id={modelHelpId}>
          {models.length > 0
            ? "Optional per-run override. Leave unset to use the App Settings default or Pi default."
            : "Model override unavailable; Pi default will be used."}
        </small>
      </div>
      <div className="kanban-start-override-field">
        <span className="kanban-start-override-label">Thinking</span>
        <span className="kanban-start-override-picker-row">
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => setThinkingPickerOpen(true)}
            disabled={disabled || thinkingLevels.length === 0}
            aria-label="Choose thinking override"
            aria-describedby={thinkingHelpId}
          >
            {thinkingChoice || "Use Pi default/configured thinking"}
            {selectedModel && !thinkingPreview.exact ? " (unverified until launch)" : ""}
          </button>
          {thinkingChoice ? (
            <button
              type="button"
              className="secondary-button compact-button"
              onClick={() => setThinkingChoice(DEFAULT_CHOICE)}
              disabled={disabled}
            >
              Clear
            </button>
          ) : null}
        </span>
        <small id={thinkingHelpId}>
          {selectedModel
            ? thinkingPreview.exact
              ? "Model-specific choices. Applied only to this session after the active model is verified; leave unset for Pi/App Settings default."
              : "Unverified preferences: exact capabilities are unavailable. Checked after session start; unsupported choices use Pi default. Leave unset for Pi/App Settings default."
            : "Choose a model override first, or leave thinking unset for Pi/App Settings default."}
        </small>
      </div>
      <p className="kanban-start-override-note" role="status">
        {loadingChoices
          ? "Loading Pi model/thinking choices…"
          : "No override is selected by default; App Settings defaults still apply when unset."}
      </p>
      {choiceWarning ? <p className="kanban-start-override-warning">{choiceWarning}</p> : null}

      {modelPickerOpen ? (
        <ModelPickerModal
          title={modelPickerTitle}
          models={models}
          onSelectModel={(model) => {
            setModelChoice(piModelValue(model));
            setThinkingChoice(DEFAULT_CHOICE);
          }}
          onClose={() => setModelPickerOpen(false)}
        />
      ) : null}
      {thinkingPickerOpen ? (
        <ThinkingLevelPickerModal
          title={thinkingPickerTitle}
          levels={thinkingLevels}
          onSelectLevel={(level) => setThinkingChoice(level)}
          onClose={() => setThinkingPickerOpen(false)}
        />
      ) : null}
    </fieldset>
  );
});
