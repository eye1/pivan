import { useCallback, useEffect, useRef, useState } from "react";
import "./CleanupSettingsSection.css";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { selectCleanupPreferences } from "../../../store/selectors/uiPrefsSelectors";
import {
  applyCleanupPreferences,
  cancelQueuedCleanupPreferences,
  queueCleanupPreferences,
} from "../../../store/thunks/cleanupPreferencesThunks";
import { CLEANUP_FIELDS, MAX_CLEANUP_HOURS, type CleanupPolicy } from "../../../shared/taskCleanup";

const DEBOUNCE_MS = 500;
type Draft = Record<keyof CleanupPolicy, string>;
function toDraft(policy: CleanupPolicy): Draft {
  return Object.fromEntries(
    CLEANUP_FIELDS.map(({ key }) => [key, String(policy[key] / 3600)]),
  ) as Draft;
}
function toPolicy(draft: Draft): CleanupPolicy | null {
  if (
    !CLEANUP_FIELDS.every(
      ({ key }) =>
        /^\d+$/.test(draft[key]) &&
        Number(draft[key]) >= 1 &&
        Number(draft[key]) <= MAX_CLEANUP_HOURS,
    )
  )
    return null;
  return Object.fromEntries(
    CLEANUP_FIELDS.map(({ key }) => [key, Number(draft[key]) * 3600]),
  ) as unknown as CleanupPolicy;
}
/** Draft is local to the form; native acknowledged policy stays in Redux. */
function CleanupForm({ policy }: { policy: CleanupPolicy }) {
  const dispatch = useAppDispatch();
  const projection = useAppSelector(selectCleanupPreferences);
  const [draft, setDraft] = useState(() => toDraft(policy));
  // A reopened form cannot safely edit an old acknowledgment while a prior
  // dialog's complete-policy write is still in flight.
  const [reopenedDuringSave] = useState(
    () => projection.applying && projection.operation === "save",
  );
  const draftRef = useRef(draft);
  const dirtyRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    const next = toPolicy(draftRef.current);
    if (dirtyRef.current && next) {
      void dispatch(queueCleanupPreferences(next));
    }
  }, [dispatch]);
  useEffect(() => () => flush(), [flush]);
  useEffect(() => {
    if (!dirtyRef.current && projection.value) {
      const next = toDraft(projection.value.policy);
      draftRef.current = next;
      setDraft(next);
    }
  }, [projection.value]);

  return (
    <div className="cleanup-settings-form">
      {CLEANUP_FIELDS.map(({ key, label, defaultHours }) => {
        const invalid =
          !/^\d+$/.test(draft[key]) ||
          Number(draft[key]) < 1 ||
          Number(draft[key]) > MAX_CLEANUP_HOURS;
        return (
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
              aria-invalid={invalid}
              min={1}
              max={MAX_CLEANUP_HOURS}
              step={1}
              required
              disabled={reopenedDuringSave && projection.applying}
              value={draft[key]}
              onChange={(event) => {
                const next = { ...draftRef.current, [key]: event.target.value };
                draftRef.current = next;
                dirtyRef.current = true;
                setDraft(next);
                dispatch(cancelQueuedCleanupPreferences());
                if (timerRef.current) clearTimeout(timerRef.current);
                timerRef.current = setTimeout(flush, DEBOUNCE_MS);
              }}
            />
          </label>
        );
      })}
      {!toPolicy(draft) && <p role="alert">Enter whole hours between 1 and 87,600.</p>}
      {projection.operation === "save" &&
        !projection.applying &&
        !projection.error &&
        projection.value &&
        toPolicy(draft) &&
        CLEANUP_FIELDS.every(
          ({ key }) => toPolicy(draft)![key] === projection.value!.policy[key],
        ) && <p role="status">Cleanup periods saved.</p>}
    </div>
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
        <div role="alert">
          <p>
            Cleanup settings unavailable: {projection.error}. The last acknowledged policy was not
            replaced by this request.
          </p>
          <button type="button" onClick={() => void dispatch(applyCleanupPreferences())}>
            Reload cleanup periods
          </button>
        </div>
      )}
      {projection.value && <CleanupForm policy={projection.value.policy} />}
    </section>
  );
}
