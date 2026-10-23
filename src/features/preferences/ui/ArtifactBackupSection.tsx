import { useEffect, useState } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { applyArtifactBackup } from "../../../store/thunks/artifactBackupThunks";
import {
  artifactBackupReceived,
  artifactBackupRequested,
  artifactBackupFailed,
} from "../../../store/slices/uiPrefsSlice";
import { onArtifactBackup } from "../../../services/artifactBackup";
import type { ArtifactBackupPreference } from "../../../shared/artifactBackup";
import "./ArtifactBackupSection.css";

function DestinationForm({
  preference,
  aliases,
  busy,
}: {
  preference: ArtifactBackupPreference;
  aliases: string[];
  busy: boolean;
}) {
  const dispatch = useAppDispatch();
  // Unsaved form mechanics only; acknowledged configuration/status stays in Redux.
  const [remote, setRemote] = useState(preference.configuration.remote);
  const [folder, setFolder] = useState(preference.configuration.folder);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void dispatch(
          applyArtifactBackup({
            type: "save",
            configuration: { ...preference.configuration, remote, folder },
          }),
        );
      }}
    >
      <label className="app-setting-row">
        <span className="app-setting-label">Dedicated Drive remote</span>
        <select
          className="modal-input"
          aria-label="Artifact backup Drive remote"
          value={remote}
          disabled={busy}
          onChange={(event) => setRemote(event.target.value)}
        >
          <option value="">Choose a configured Drive remote</option>
          {remote && !aliases.includes(remote) && (
            <option value={remote} disabled>
              {remote} (unavailable)
            </option>
          )}
          {aliases.map((alias) => (
            <option key={alias} value={alias}>
              {alias}
            </option>
          ))}
        </select>
      </label>
      <label className="app-setting-row">
        <span className="app-setting-label">Destination folder</span>
        <input
          className="modal-input"
          aria-label="Artifact backup destination folder"
          value={folder}
          disabled={busy}
          placeholder="pivan-workspace-artifacts"
          onChange={(event) => setFolder(event.target.value)}
        />
      </label>
      <button
        className="secondary-button compact-button"
        type="submit"
        disabled={busy || !aliases.includes(remote) || !folder.trim()}
      >
        Save backup destination
      </button>
    </form>
  );
}
const time = (at: number | null | undefined) =>
  at ? new Date(at).toLocaleString() : "Never verified";

export function ArtifactBackupSection({ onRequestHelp }: { onRequestHelp?: () => void }) {
  const dispatch = useAppDispatch();
  const root = useAppSelector((state) => state.workspace.summary?.root ?? null);
  const projection = useAppSelector((state) => state.uiPrefs.artifactBackup);
  const snapshot = projection.root === root ? projection.snapshot : null;
  const preference = snapshot?.preference;
  useEffect(() => {
    if (!root) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void onArtifactBackup((snapshot) => {
      if (!disposed) dispatch(artifactBackupReceived({ snapshot }));
    })
      .then((unlisten) => {
        if (disposed) {
          unlisten();
          return;
        }
        stop = unlisten;
        void dispatch(applyArtifactBackup({ type: "read" }));
      })
      .catch(() => {
        if (disposed) return;
        const requestId = `artifact-subscription-${root}`;
        dispatch(artifactBackupRequested({ root, requestId }));
        dispatch(
          artifactBackupFailed({
            requestId,
            error: "Artifact status subscription unavailable; reopen Settings to reconnect.",
          }),
        );
      });
    return () => {
      disposed = true;
      stop?.();
    };
  }, [dispatch, root]);
  const error = projection.root === root ? (projection.error ?? snapshot?.error) : null;
  const busy = projection.applying || !preference;
  const configured = !!preference?.configuration.remote && !!preference.configuration.folder;
  return (
    <section
      className="app-settings-section app-settings-section-card artifact-backup-section"
      aria-labelledby="artifact-backup-title"
    >
      <h3 id="artifact-backup-title" className="app-settings-section-title">
        Artifact Drive backup
      </h3>
      <p className="app-setting-description">
        Back up non-hidden regular files in this workspace’s artifacts folder, including nested
        files of any type. Changes request a backup; hourly fallback while Pivan runs. All starts,
        including manual retries, are at least five minutes apart. No extra writing-settle delay.
      </p>
      <p className="app-setting-description">
        Different remote content is automatically replaced after safe identity checks; identical
        content is skipped. Remote-only files are never deleted. This is not a version archive or
        restore tool. Configure rclone privately first; no login or credentials are collected here.
      </p>
      <p className="app-setting-description">
        {root ? `Backup workspace: ${root}` : "Select a workspace to configure artifact backup."}
      </p>
      <p className="app-setting-description">
        Optional AI help for setup or troubleshooting uses normal model costs. Scheduled backups
        never use AI. Authentication stays in your local terminal/browser; never paste credentials
        into chat.
      </p>
      <button
        type="button"
        className="secondary-button compact-button"
        disabled={!root || !onRequestHelp}
        onClick={onRequestHelp}
      >
        Help me configure a backup
      </button>
      <label className="app-setting-row">
        <span className="app-setting-label">Automatic artifact backup</span>
        <input
          type="checkbox"
          aria-label="Automatic artifact backup"
          checked={preference?.configuration.enabled ?? false}
          disabled={busy || (!preference?.configuration.enabled && (!configured || !!error))}
          onChange={(event) =>
            preference &&
            void dispatch(
              applyArtifactBackup({
                type: "save",
                configuration: { ...preference.configuration, enabled: event.target.checked },
              }),
            )
          }
        />
      </label>
      {preference && (
        <DestinationForm
          key={`${preference.workspaceRoot}-${preference.revision}`}
          preference={preference}
          aliases={projection.aliases}
          busy={busy}
        />
      )}
      {error && <p role="alert">Backup unavailable: {error}</p>}
      {snapshot?.error && (
        <button
          type="button"
          className="secondary-button compact-button"
          disabled={projection.applying}
          onClick={() => void dispatch(applyArtifactBackup({ type: "reload" }))}
        >
          Reload backup configuration after repair
        </button>
      )}
      {projection.applying && <p role="status">Loading or saving backup settings…</p>}
      <p>Last verified successful backup: {time(preference?.lastSuccessAt)}</p>
      {snapshot?.running && (
        <p role="status">
          Backup running for {snapshot.running.workspaceRoot} → {snapshot.running.target}. An
          admitted upload finishes even when automation is turned Off or the workspace changes.
        </p>
      )}
      {snapshot?.queued && (
        <p role="status">
          {snapshot.queued === "manual" ? "Manual backup" : "Automatic backup"} queued
          {snapshot.earliestStartAt ? `; earliest start ${time(snapshot.earliestStartAt)}` : ""}.
          Waiting for cooldown and any current run.
        </p>
      )}
      {snapshot?.outcome && (
        <p>
          Latest backup attempt {snapshot.outcome.run.id}: {snapshot.outcome.run.workspaceRoot} →{" "}
          {snapshot.outcome.run.target}; started {time(snapshot.outcome.run.startedAt)}.
        </p>
      )}
      {snapshot?.outcome?.error && (
        <p role="alert">
          Latest backup failed: {snapshot.outcome.error} Previous verified success is retained;
          partial remote effects may remain.
        </p>
      )}
      {snapshot?.outcome?.result && (
        <p>
          Latest result: {snapshot.outcome.result.verified} verified,{" "}
          {snapshot.outcome.result.identical} identical, {snapshot.outcome.result.uploaded}{" "}
          uploaded, {snapshot.outcome.result.replaced} replaced, {snapshot.outcome.result.excluded}{" "}
          excluded.
          {snapshot.outcome.result.verified === 0 ? " No files backed up; no remote deletion." : ""}
        </p>
      )}
      <button
        type="button"
        className="secondary-button compact-button"
        disabled={busy || !configured || !!error}
        onClick={() => void dispatch(applyArtifactBackup({ type: "run" }))}
      >
        {snapshot?.outcome?.error ? "Retry backup now" : "Back up now"}
      </button>{" "}
      <button
        type="button"
        className="secondary-button compact-button"
        disabled={!root || projection.applying}
        onClick={() => void dispatch(applyArtifactBackup({ type: "read" }))}
      >
        Reload backup status
      </button>
    </section>
  );
}
