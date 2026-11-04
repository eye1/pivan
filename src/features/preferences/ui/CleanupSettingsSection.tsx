import { useEffect, useState } from "react";
import "./CleanupSettingsSection.css";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { selectCleanupPreferences } from "../../../store/selectors/uiPrefsSelectors";
import { applyCleanupPreferences } from "../../../store/thunks/cleanupPreferencesThunks";
import { CLEANUP_FIELDS, MAX_CLEANUP_HOURS, type CleanupPolicy } from "../../../shared/taskCleanup";

/** Only unsaved numeric text is local; native acknowledged policy lives in uiPrefs. */
function CleanupForm({ policy, disabled }: { policy: CleanupPolicy; disabled: boolean }) {
  const dispatch = useAppDispatch();
  const [draft, setDraft] = useState(() =>
    Object.fromEntries(CLEANUP_FIELDS.map(({ key }) => [key, String(policy[key] / 3600)])),
  );
  const valid = CLEANUP_FIELDS.every(
    ({ key }) =>
      /^\d+$/.test(draft[key]) &&
      Number(draft[key]) >= 1 &&
      Number(draft[key]) <= MAX_CLEANUP_HOURS,
  );
  return (
    <form
      className="cleanup-settings-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid || disabled) return;
        const next: CleanupPolicy = { ...policy };
        for (const { key } of CLEANUP_FIELDS) next[key] = Number(draft[key]) * 3600;
        void dispatch(applyCleanupPreferences(next));
      }}
    >
      {CLEANUP_FIELDS.map(({ key, label, defaultHours }) => (
        <label className="app-setting-row" key={key}>
          <span className="app-setting-copy">
            <span className="app-setting-label">{label}</span>
            <span className="app-setting-description">
              Default: {defaultHours} hours{defaultHours === 168 ? " (7 days)" : ""}.
            </span>
          </span>
          <input
            className="modal-input cleanup-period-input"
            type="number"
            aria-label={`${label} (hours)`}
            aria-describedby="cleanup-period-help"
            min={1}
            max={MAX_CLEANUP_HOURS}
            step={1}
            required
            disabled={disabled}
            value={draft[key]}
            onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
          />
        </label>
      ))}
      <p id="cleanup-period-help" className="app-setting-description">
        Whole hours from 1 to 87,600 (10 years). All four periods are saved together.
      </p>
      <button
        className="secondary-button compact-button"
        type="submit"
        disabled={!valid || disabled}
      >
        Save cleanup periods
      </button>
    </form>
  );
}

export function CleanupSettingsSection() {
  const dispatch = useAppDispatch();
  const projection = useAppSelector(selectCleanupPreferences);
  useEffect(() => {
    void dispatch(applyCleanupPreferences());
  }, [dispatch]);
  return (
    <section
      className="app-settings-section app-settings-section-card cleanup-settings-section"
      aria-labelledby="cleanup-settings-title"
    >
      <h3 id="cleanup-settings-title" className="app-settings-section-title">
        Scheduled cleanup expiration
      </h3>
      <p className="app-setting-description">
        Installation-wide across all workspaces. Age is measured from each task’s current Closed at,
        including already-closed tasks. Saved changes apply on the next ordinary sweep; an in-flight
        sweep keeps its captured periods. Saving does not run cleanup or change its hourly schedule.
      </p>
      <p className="app-setting-description">
        Shortening a period can permanently delete existing resources at the next sweep. Reopen a
        task before expiry to protect it. Deleted content may not be recoverable; local branch refs
        are preserved.
      </p>
      {projection.applying && (
        <p role="status">
          {projection.operation === "save" ? "Saving cleanup periods…" : "Loading cleanup periods…"}
        </p>
      )}
      {projection.error && (
        <p role="alert">
          Cleanup settings unavailable: {projection.error}. The last acknowledged policy was not
          replaced by this request.
        </p>
      )}
      {projection.value && (
        <CleanupForm
          key={projection.value.revision}
          policy={projection.value.policy}
          disabled={projection.applying}
        />
      )}
      {projection.operation === "save" && !projection.applying && !projection.error && (
        <p role="status">Cleanup periods saved.</p>
      )}
      <button
        className="secondary-button compact-button"
        type="button"
        disabled={projection.applying}
        onClick={() => void dispatch(applyCleanupPreferences())}
      >
        Reload cleanup periods
      </button>
    </section>
  );
}
