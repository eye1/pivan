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

  const modelHelpId = useId();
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

  const fieldsetClassName = ["kanban-pushback-fields", "kanban-start-overrides", className]
    .filter(Boolean)
    .join(" ");

  const unsetModelLabel = defaultModel ? `Default: ${formatPiModelLabel(defaultModel)}` : null;
  const unsetThinkingLabel = defaultThinking ? `Default: ${defaultThinking}` : null;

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
            aria-label={
              !selectedModel && unsetModelLabel
                ? `Choose model override · ${unsetModelLabel}`
                : "Choose model override"
            }
            aria-describedby={modelHelpId}
          >
            {selectedModel
              ? formatPiModelLabel(selectedModel)
              : (unsetModelLabel ?? "Use Pi default/configured model")}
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
        <small id={modelHelpId}>
          Optional per-run override. Leave unset to use the App Settings default or Pi default.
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
            aria-label={
              !thinkingChoice && unsetThinkingLabel
                ? `Choose thinking override · ${unsetThinkingLabel}`
                : "Choose thinking override"
            }
            aria-describedby={thinkingHelpId}
          >
            {thinkingChoice || (unsetThinkingLabel ?? "Use Pi default/configured thinking")}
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
      {loadingChoices || (!unsetModelLabel && !unsetThinkingLabel) ? (
        <p className="kanban-start-override-note" role="status">
          {loadingChoices
            ? "Loading Pi model/thinking choices…"
            : "No override is selected by default; App Settings defaults still apply when unset."}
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
