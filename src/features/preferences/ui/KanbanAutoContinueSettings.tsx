import { useEffect, useState } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { applyKanbanAutoContinue } from "../../../store/thunks/kanbanAutoContinueThunks";
import { formatPiModelLabel } from "../../../shared/piModel";
import { useModelChoices } from "../../session-interaction/hooks/useModelChoices";
import { ModelPickerModal } from "../../session-interaction/ui/PiModelPickerModal";
import type { AvailableModel } from "../../../types/piRpc";

function EscalationPicker({
  onSelectModel,
  onClose,
}: {
  onSelectModel: (model: AvailableModel) => void;
  onClose: () => void;
}) {
  const { models, loading, cached, warning, refresh } = useModelChoices();
  return (
    <ModelPickerModal
      title="Choose escalation model"
      models={models}
      loading={loading}
      cached={cached}
      warning={warning}
      onRefresh={refresh}
      onClose={onClose}
      onSelectModel={onSelectModel}
    />
  );
}

export function KanbanAutoContinueSettings() {
  const dispatch = useAppDispatch();
  const { value, pending, error } = useAppSelector((state) => state.uiPrefs.kanbanAutoContinue);
  const [pickerOpen, setPickerOpen] = useState(false);
  useEffect(() => {
    void dispatch(applyKanbanAutoContinue());
  }, [dispatch]);

  const model = value?.escalationModel;
  return (
    <>
      <label className="app-setting-row">
        <span className="app-setting-copy">
          <span className="app-setting-label">Automatic continues</span>
          <span className="app-setting-description">
            When a worker stops without recording why. 0 skips regular continues.
          </span>
        </span>
        <select
          aria-label="Automatic continues"
          className="modal-input kanban-auto-continue-cap"
          disabled={!value || pending}
          value={value?.cap ?? ""}
          onChange={(event) => {
            if (value)
              void dispatch(applyKanbanAutoContinue({ ...value, cap: Number(event.target.value) }));
          }}
        >
          {!value && <option value="">—</option>}
          {Array.from({ length: 11 }, (_, count) => (
            <option key={count} value={count}>
              {count}
            </option>
          ))}
        </select>
      </label>
      <div className="app-setting-row app-setting-action-row">
        <span className="app-setting-copy">
          <span className="app-setting-label">Escalation model</span>
          <span className="app-setting-description">
            Optional: one more try on this model after the limit.
          </span>
        </span>
        <span className="app-setting-actions">
          <span className="app-setting-value">
            {model ? formatPiModelLabel(model) : value ? "None" : "—"}
          </span>
          <button
            type="button"
            className="secondary-button compact-button"
            disabled={!value || pending}
            onClick={() => setPickerOpen(true)}
          >
            Choose model
          </button>
          <button
            type="button"
            className="secondary-button compact-button"
            disabled={!value || !model || pending}
            onClick={() => {
              if (value)
                void dispatch(applyKanbanAutoContinue({ ...value, escalationModel: null }));
            }}
          >
            Clear
          </button>
        </span>
      </div>
      {error && (
        <p role="alert">
          Could not {value ? "save" : "load"} automatic continuation settings: {error}
        </p>
      )}
      {pickerOpen && value && (
        <EscalationPicker
          onClose={() => setPickerOpen(false)}
          onSelectModel={({ provider, id }) => {
            setPickerOpen(false);
            void dispatch(applyKanbanAutoContinue({ ...value, escalationModel: { provider, id } }));
          }}
        />
      )}
    </>
  );
}
