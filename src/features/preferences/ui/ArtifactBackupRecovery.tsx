import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { applyArtifactBackup } from "../../../store/thunks/artifactBackupThunks";
import { useModalEscapeClose } from "../../../hooks/useModalEscapeClose";
import "./ArtifactBackupRecovery.css";

export interface RecoveryScope {
  root: string;
  revision: number;
  generation: number;
  target: string;
}

/** Local disclosure/confirmation only; native owns operation state and all effects. */
export function ArtifactBackupRecovery({
  scope,
  onClose,
}: {
  scope: RecoveryScope;
  onClose: () => void;
}) {
  const dispatch = useAppDispatch();
  const currentRoot = useAppSelector((state) => state.workspace.summary?.root);
  const projection = useAppSelector((state) => state.uiPrefs.artifactBackup);
  const snapshot = projection.snapshot;
  const current =
    currentRoot === scope.root &&
    snapshot?.workspaceRoot === scope.root &&
    snapshot.generation === scope.generation &&
    snapshot.preference?.revision === scope.revision &&
    `${snapshot.preference.configuration.remote}:${snapshot.preference.configuration.folder}` ===
      scope.target;
  const recovery =
    current &&
    snapshot.recovery?.revision === scope.revision &&
    snapshot.recovery.target === scope.target
      ? snapshot.recovery
      : null;
  const busy =
    projection.applying || recovery?.status === "preparing" || recovery?.status === "verifying";
  const [confirmed, setConfirmed] = useState(false);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
  }, []);
  useModalEscapeClose(onClose);
  const request = (action: "begin" | "finish" | "cancel") => {
    if (!current || busy) return;
    void dispatch(
      applyArtifactBackup({ type: "recover", ...scope, action, operation: recovery?.id ?? null }),
    );
  };
  return createPortal(
    <div className="modal-backdrop">
      <section
        className="modal-card artifact-backup-recovery"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drive-recovery-title"
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const controls = [
            ...event.currentTarget.querySelectorAll<HTMLElement>(
              "button:not(:disabled), input:not(:disabled), textarea:not(:disabled)",
            ),
          ];
          const first = controls[0],
            last = controls[controls.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          }
          if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
      >
        <header>
          <h2 id="drive-recovery-title">Reconnect Artifact Drive</h2>
          <button
            className="secondary-button compact-button"
            ref={close}
            type="button"
            onClick={onClose}
          >
            Close
          </button>
        </header>
        <p>
          Authentication was rejected. Reconnect only this existing remote; no AI session, backup,
          new remote or sharing change is started here.
        </p>
        <dl>
          <dt>Workspace</dt>
          <dd>{scope.root}</dd>
          <dt>Destination</dt>
          <dd>{scope.target}</dd>
          <dt>Dedicated configuration</dt>
          <dd>{scope.root}/.pivan/artifact-backup/rclone.conf</dd>
        </dl>
        {!current ? (
          <p role="alert">
            Workspace or configuration changed. Close and reopen recovery for the intended
            destination.
          </p>
        ) : (
          <>
            <p>
              Privately confirm the intended Google account and private destination. An alias or
              successful directory read cannot prove ownership or privacy. Never paste tokens,
              authorization codes, config contents or authenticated URLs into Pivan or chat.
            </p>
            <label>
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />{" "}
              I have confirmed this existing account and destination privately.
            </label>
            {(!recovery || ["failed", "cancelled", "expired"].includes(recovery.status)) && (
              <button
                className="secondary-button compact-button"
                type="button"
                disabled={!confirmed || busy || Boolean(snapshot?.running)}
                onClick={() => request("begin")}
              >
                Prepare private reconnect
              </button>
            )}
            {recovery?.status === "guided" && (
              <>
                <p>
                  In your private Terminal, run this credential-free command. It reconnects a
                  temporary private pin of the existing remote. Finish the entire rclone flow and
                  wait for successful command completion, not just browser success.
                </p>
                <textarea
                  className="modal-input"
                  aria-label="Private reconnect command"
                  readOnly
                  value={recovery.command ?? "Command unavailable; cancel and reopen recovery."}
                  rows={5}
                />
                <p>
                  Preserve the current Shared Drive choice: choose No to changing an existing Shared
                  Drive ID. If this remote is not a Shared Drive, choose No to configuring one.
                  Cancel for unknown prompts or uncertain account/folder intent; never guess or
                  create a remote.
                </p>
                <p>
                  After the command completes, Finish saves only refreshed credentials if the
                  original configuration is unchanged, then reads destination directory metadata
                  with a fresh process. No upload/probe folder is created.
                </p>
                <button
                  className="secondary-button compact-button"
                  type="button"
                  disabled={!confirmed || busy || !recovery.command}
                  onClick={() => request("finish")}
                >
                  Finish and verify access
                </button>
                <button
                  className="secondary-button compact-button"
                  type="button"
                  disabled={busy}
                  onClick={() => request("cancel")}
                >
                  Cancel reconnect
                </button>
              </>
            )}
            {recovery && (
              <p role="status">
                {recovery.status === "verified"
                  ? "Drive directory access verified. This is not a verified backup; access verification did not change backup history."
                  : recovery.status === "failed"
                    ? "Reconnect did not complete or directory access was not verified. Check compatible rclone 1.75.2, private command completion, unchanged config and destination access before preparing again. Saved credentials, if any, are not rolled back."
                    : recovery.status === "cancelled" || recovery.status === "expired"
                      ? "Recovery cancelled or expired. No access recovery claimed; previously saved credentials are not rolled back."
                      : recovery.status === "preparing"
                        ? "Preparing a private configuration pin; backups are excluded."
                        : recovery.status === "verifying"
                          ? "Checking completed save and read-only directory access; backups are excluded."
                          : "Waiting for your private Terminal command. Recovery expires after 15 minutes; Close hides this guide without cancelling it."}
              </p>
            )}
            {recovery?.status === "verified" && (
              <button
                className="secondary-button compact-button"
                type="button"
                disabled={
                  !confirmed || busy || Boolean(snapshot?.running) || snapshot?.queued === "manual"
                }
                onClick={() => {
                  if (current) void dispatch(applyArtifactBackup({ type: "run" }));
                }}
              >
                {snapshot?.queued === "manual"
                  ? "Retry queued — ordinary cooldown applies"
                  : "Retry backup now"}
              </button>
            )}
            {recovery?.status === "failed" && recovery.error && (
              <p role="alert">{recovery.error}</p>
            )}
            {projection.error && <p role="alert">{projection.error}</p>}
            <p>
              Recurring expiry can occur for a custom Google OAuth project in external Testing. That
              status is not established here; check it privately if needed. This flow changes no
              project policy and promises no permanent credentials.
            </p>
          </>
        )}
      </section>
    </div>,
    document.body,
  );
}
