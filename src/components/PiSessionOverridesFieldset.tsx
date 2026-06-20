import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from "react";
import { piRpcGetAvailableModelsSnapshot, piRpcGetSettingsSnapshot } from "../services/piRpc";
import type { AvailableModel } from "../types/piRpc";
import { ModelPickerModal } from "./PiModelPickerModal";
import { formatPiModelLabel, piModelValue } from "../lib/defaultPiModel";
import { uniqueThinkingLevels } from "../lib/defaultPiThinking";
import type { PiSessionOverrides } from "../lib/piSessionOverrides";

export type { PiSessionOverrides } from "../lib/piSessionOverrides";

/**
 * Imperative handle so parent dialogs can read the currently-selected overrides
 * at submit time without lifting the choice state out of the fieldset. The
 * fieldset owns its own loading/choice state (A14: user-driven UI intent).
 */
export interface PiSessionOverridesFieldsetHandle {
  buildOverrides: () => PiSessionOverrides | undefined;
}

const DEFAULT_CHOICE = "";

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
    className?: string;
  }
>(function PiSessionOverridesFieldset(
  {
    disabled,
    legend = "Optional Pi session overrides",
    modelPickerTitle = "Choose model",
    className,
  },
  ref,
) {
  const [modelChoice, setModelChoice] = useState(DEFAULT_CHOICE);
  const [thinkingChoice, setThinkingChoice] = useState(DEFAULT_CHOICE);
  const [models, setModels] = useState<AvailableModel[]>([]);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [thinkingLevels, setThinkingLevels] = useState<readonly string[]>([]);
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
        setModels(modelsResult.value?.models ?? []);
      } else {
        setModels([]);
        warnings.push(
          "Model choices unavailable; the session will use the App Settings default or Pi default unless you leave the model override unset.",
        );
      }

      if (settingsResult.status === "fulfilled") {
        setThinkingLevels(uniqueThinkingLevels(settingsResult.value?.settings?.thinkingLevels));
      } else {
        setThinkingLevels(uniqueThinkingLevels(undefined));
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
    <fieldset className={fieldsetClassName}>
      <legend>{legend}</legend>
      <label>
        <span>Model</span>
        <span className="kanban-start-model-picker-row">
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => setModelPickerOpen(true)}
            disabled={disabled || models.length === 0}
            aria-label="Choose model override"
          >
            {selectedModel ? formatPiModelLabel(selectedModel) : "Use Pi default/configured model"}
          </button>
          {selectedModel ? (
            <button
              type="button"
              className="secondary-button compact-button"
              onClick={() => setModelChoice(DEFAULT_CHOICE)}
              disabled={disabled}
            >
              Clear
            </button>
          ) : null}
        </span>
        <small>
          {models.length > 0
            ? "Optional per-run override. Leave unset to use the App Settings default or Pi default."
            : "Model override unavailable; Pi default will be used."}
        </small>
      </label>
      <label>
        <span>Thinking</span>
        <select
          value={thinkingChoice}
          onChange={(event) => setThinkingChoice(event.target.value)}
          disabled={disabled}
        >
          <option value={DEFAULT_CHOICE}>Use Pi default/configured thinking</option>
          {thinkingLevels.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
        <small>Applied only to this session before its initial prompt.</small>
      </label>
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
          onSelectModel={(model) => setModelChoice(piModelValue(model))}
          onClose={() => setModelPickerOpen(false)}
        />
      ) : null}
    </fieldset>
  );
});
