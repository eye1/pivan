import { forwardRef, useEffect, useId, useImperativeHandle, useMemo, useState } from "react";
import { useModelChoices } from "../hooks/useModelChoices";
import type { AvailableModel } from "../../../types/piRpc";
import { ModelPickerModal } from "./PiModelPickerModal";
import { ThinkingLevelPickerModal } from "./ThinkingLevelPickerModal";
import { formatPiModelLabel, piModelValue, type DefaultPiModel } from "../../../shared/piModel";
import { getModelThinkingLevelPreview } from "../../../lib/piThinkingCapabilities";
import type { PiSessionOverrides } from "../../../lib/piSessionOverrides";

export type { PiSessionOverrides } from "../../../lib/piSessionOverrides";

export interface PiSessionOverridesFieldsetHandle {
  buildOverrides: () => PiSessionOverrides | undefined;
}

const DEFAULT_CHOICE = "";
const UNVERIFIED_THINKING_PREFERENCES = ["off", "minimal", "low", "medium", "high", "xhigh"];

export const PiSessionOverridesFieldset = forwardRef<
  PiSessionOverridesFieldsetHandle,
  {
    disabled?: boolean;
    defaultModel?: DefaultPiModel | null;
    defaultThinking?: string | null;
    legend?: string;
    modelPickerTitle?: string;
    thinkingPickerTitle?: string;
    className?: string;
    onPickerOpenChange?: (open: boolean) => void;
  }
>(function PiSessionOverridesFieldset(
  {
    disabled,
    defaultModel,
    defaultThinking,
    legend = "Optional AI session overrides",
    modelPickerTitle = "Choose model",
    thinkingPickerTitle = "Choose thinking level",
    className,
    onPickerOpenChange,
  },
  ref,
) {
  const [modelChoice, setModelChoice] = useState<AvailableModel | null>(null);
  const [thinkingChoice, setThinkingChoice] = useState(DEFAULT_CHOICE);
  const {
    models,
    loading: loadingChoices,
    cached,
    warning: choiceWarning,
    refresh,
  } = useModelChoices();
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [thinkingPickerOpen, setThinkingPickerOpen] = useState(false);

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

  const thinkingHelpId = useId();

  const selectedModel = useMemo(
    () =>
      modelChoice
        ? (models.find((model) => piModelValue(model) === piModelValue(modelChoice)) ?? modelChoice)
        : null,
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

  const fieldsetClassName = ["kanban-start-overrides", className].filter(Boolean).join(" ");

  const unsetModelLabel = `Default: ${defaultModel ? formatPiModelLabel(defaultModel) : "Pi chooses"}`;
  const unsetThinkingLabel = `Default: ${defaultThinking || "Pi chooses"}`;
  const modelLabel = selectedModel ? formatPiModelLabel(selectedModel) : unsetModelLabel;
  const thinkingLabel =
    (thinkingChoice || unsetThinkingLabel) +
    (selectedModel && !thinkingPreview.exact ? " (unverified until launch)" : "");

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
            disabled={disabled}
            aria-label={`Choose model override · ${modelLabel}`}
            title={modelLabel}
          >
            <span className="kanban-start-override-model-value">{modelLabel}</span>
          </button>
          {selectedModel ? (
            <button
              type="button"
              className="secondary-button compact-button"
              onClick={() => {
                setModelChoice(null);
                setThinkingChoice(DEFAULT_CHOICE);
              }}
              disabled={disabled}
            >
              Clear
            </button>
          ) : null}
        </span>
      </div>
      <div className="kanban-start-override-field">
        <span className="kanban-start-override-label">Thinking</span>
        <span className="kanban-start-override-picker-row">
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => setThinkingPickerOpen(true)}
            disabled={disabled || thinkingLevels.length === 0}
            aria-label={`Choose thinking override · ${thinkingLabel}`}
            aria-describedby={selectedModel ? undefined : thinkingHelpId}
          >
            {thinkingLabel}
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
        {!selectedModel ? (
          <small id={thinkingHelpId}>Choose a model to change thinking.</small>
        ) : null}
      </div>
      {loadingChoices ? (
        <p className="kanban-start-override-note" role="status">
          Loading Pi model/thinking choices…
        </p>
      ) : null}
      {selectedModel &&
      !models.some((model) => piModelValue(model) === piModelValue(selectedModel)) ? (
        <p className="kanban-start-override-warning">
          Selected model is unverified in the current catalog. Kept for launch validation; clear it
          to use defaults.
        </p>
      ) : null}
      {choiceWarning && !disabled ? (
        <p className="kanban-start-override-warning">{choiceWarning}</p>
      ) : null}

      {modelPickerOpen ? (
        <ModelPickerModal
          title={modelPickerTitle}
          models={models}
          loading={loadingChoices}
          cached={cached}
          warning={choiceWarning}
          onRefresh={refresh}
          onSelectModel={(model) => {
            setModelChoice(model);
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
