import { useEffect, useMemo, useState } from "react";
import { startPresentationInterval } from "../../../shared/rendering/presentationActivity";
import {
  getAboutInfo,
  getRuntimeCliTools,
  type AboutInfo,
  type RuntimeToolDiagnostic,
} from "../../../services/about";
import { getLatestStartupDiagnostics } from "../../onboarding/diagnostics";
import { formatWorkspaceSelectionDiagnostics } from "../../onboarding/domain/workspaceSelectionDiagnostics";
import {
  buildDiagnosticSummary,
  formatProcessUptime,
  formatRuntimeTool,
  groupRuntimeTools,
  valueOrDash,
  warningDetails,
} from "../domain/aboutSummary";
import { useAppSelector } from "../../../store/hooks";
import { useModalEscapeClose } from "../../../hooks/useModalEscapeClose";
import { WorkspaceDriftIndicator } from "./WorkspaceDriftIndicator";

import { copyDiagnosticText } from "./copyDiagnosticText";

const APP_SHORTCUTS = [
  { keys: "⌘1", action: "Toggle Sidebar AI Sessions" },
  { keys: "⌘2", action: "Toggle Sidebar Files" },
  { keys: "⌘3", action: "Toggle Sidebar Diff" },
  { keys: "⌘4", action: "Toggle Sidebar Epics" },
  { keys: "⌘5", action: "Open the live cockpit" },
  { keys: "⌘6", action: "Open the Kanban board" },
  { keys: "⌘7", action: "Open Editor (last viewed file)" },
  { keys: "⌘E", action: "Open Recent files" },
  { keys: "⌘⇧N", action: "New AI Session" },
];

export function AboutDialog({
  onClose,
  onTemplateReview,
}: {
  onClose: () => void;
  onTemplateReview?: (workspaceRoot: string, observations: string) => string | null;
}) {
  const [tools, setTools] = useState<RuntimeToolDiagnostic[] | null>(null);
  const [toolError, setToolError] = useState<string | null>(null);
  const [aboutInfo, setAboutInfo] = useState<AboutInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [uptimeAnchor, setUptimeAnchor] = useState<{ baseMs: number; receivedAt: number } | null>(
    null,
  );
  const [nowMs, setNowMs] = useState(0);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const startupDiagnostics = getLatestStartupDiagnostics();
  const startupWarnings = startupDiagnostics.warnings;
  const workspaceSummary = useAppSelector((s) => s.workspace.summary);
  const workspaceRoot = workspaceSummary?.root ?? null;
  const repoPath = workspaceSummary?.repos.find((repo) => repo.name === "pivan")?.path ?? null;

  useEffect(() => {
    let cancelled = false;
    void getAboutInfo()
      .then((info) => {
        if (!cancelled) {
          const receivedAt = Date.now();
          setAboutInfo(info);
          setUptimeAnchor(
            info.processUptimeMs === null ? null : { baseMs: info.processUptimeMs, receivedAt },
          );
          setNowMs(receivedAt);
          setLoadError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!uptimeAnchor) return;
    return startPresentationInterval(() => setNowMs(Date.now()), 1000);
  }, [uptimeAnchor]);

  useEffect(() => {
    let cancelled = false;
    void getRuntimeCliTools()
      .then((snapshot) => {
        if (!cancelled) setTools(snapshot);
      })
      .catch((error: unknown) => {
        if (!cancelled) setToolError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const diagnosticSummary = useMemo(
    () =>
      aboutInfo
        ? buildDiagnosticSummary(
            aboutInfo,
            repoPath,
            startupWarnings,
            tools,
            toolError,
            formatWorkspaceSelectionDiagnostics(aboutInfo.workspaceSelectionDiagnostics),
          )
        : "",
    [aboutInfo, repoPath, startupWarnings, tools, toolError],
  );

  async function copyDiagnostics() {
    setCopyStatus(
      await copyDiagnosticText(
        () => diagnosticSummary,
        navigator.clipboard ? (value) => navigator.clipboard.writeText(value) : undefined,
      ),
    );
  }

  useModalEscapeClose(onClose);

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal-card about-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-dialog-title"
      >
        <div className="about-hero">
          <div className="about-logo" aria-hidden="true">
            RH
          </div>
          <div>
            <div id="about-dialog-title" className="hero-title modal-title">
              Pivan
            </div>
            <p className="about-tagline">
              Desktop cockpit for markdown task state, Pi RPC sessions, git diffs, and Kanban runs.
            </p>
          </div>
        </div>

        {loadError ? (
          <div className="inline-error">About details unavailable: {loadError}</div>
        ) : null}

        <div className="about-build-workspace-flow">
          <section className="about-section" aria-labelledby="about-build-title">
            <h3 id="about-build-title" className="app-settings-section-title">
              Build
            </h3>
            <dl className="about-grid about-grid-compact about-build-grid">
              <div>
                <dt>Version</dt>
                <dd>{aboutInfo ? aboutInfo.version : "Loading…"}</dd>
              </div>
              <div>
                <dt>Mode</dt>
                <dd>{aboutInfo ? aboutInfo.buildMode : "Loading…"}</dd>
              </div>
              <div>
                <dt>Runtime</dt>
                <dd>
                  {aboutInfo
                    ? `${aboutInfo.os}/${aboutInfo.arch} · pid ${aboutInfo.pid}`
                    : "Loading…"}
                </dd>
              </div>
              <div className="about-build-commit">
                <dt>Commit</dt>
                <dd>{aboutInfo ? valueOrDash(aboutInfo.commitSha) : "Loading…"}</dd>
              </div>
              <div className="about-build-reloads">
                <dt>UI reloads</dt>
                <dd>{aboutInfo ? aboutInfo.uiReloadCount : "Loading…"}</dd>
              </div>
              <div className="about-build-running-time">
                <dt>Running time</dt>
                <dd>
                  {!aboutInfo
                    ? "Loading…"
                    : uptimeAnchor
                      ? formatProcessUptime(uptimeAnchor.baseMs + (nowMs - uptimeAnchor.receivedAt))
                      : "—"}
                </dd>
              </div>
            </dl>
          </section>

          <section className="about-section" aria-labelledby="about-shortcuts-title">
            <h3 id="about-shortcuts-title" className="app-settings-section-title">
              Shortcuts
            </h3>
            <dl className="about-shortcuts-list" aria-label="Application shortcuts">
              {APP_SHORTCUTS.map((shortcut) => (
                <div key={shortcut.keys} className="about-shortcut-row">
                  <dt>
                    <kbd>{shortcut.keys}</kbd>
                  </dt>
                  <dd>{shortcut.action}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="about-section" aria-labelledby="about-workspace-title">
            <h3 id="about-workspace-title" className="app-settings-section-title">
              Workspace
            </h3>
            <dl className="about-grid about-grid-compact about-workspace-grid">
              <div className="about-grid-span">
                <dt>Harness root</dt>
                <dd>{valueOrDash(workspaceRoot)}</dd>
              </div>
              <div className="about-grid-span">
                <dt>Pivan repo</dt>
                <dd>{valueOrDash(repoPath)}</dd>
              </div>
              <div className="about-grid-span">
                <dt>Dev instance</dt>
                <dd>
                  {aboutInfo
                    ? `${valueOrDash(aboutInfo.devInstanceId)} · app ${valueOrDash(aboutInfo.devPort)} · bridge ${valueOrDash(aboutInfo.devBridgePort)}`
                    : "Loading…"}
                </dd>
              </div>
            </dl>
            <WorkspaceDriftIndicator
              key={workspaceRoot ?? "no-workspace"}
              root={workspaceRoot}
              onReview={
                onTemplateReview &&
                ((root, observations) => {
                  const session = onTemplateReview(root, observations);
                  if (session) onClose();
                  return Boolean(session);
                })
              }
            />
          </section>
        </div>

        <section className="about-section" aria-labelledby="about-pi-runtime-title">
          <h3 id="about-pi-runtime-title" className="app-settings-section-title">
            Pi runtime
          </h3>
          <dl className="about-grid about-grid-compact">
            <div>
              <dt>Active source</dt>
              <dd>{aboutInfo ? aboutInfo.piRuntime.activeSource : "Loading…"}</dd>
            </div>
            <div>
              <dt>Override</dt>
              <dd>{aboutInfo ? valueOrDash(aboutInfo.piRuntime.overrideSource) : "Loading…"}</dd>
            </div>
            <div className="about-grid-span">
              <dt>Bundled Pi</dt>
              <dd>
                {aboutInfo
                  ? `${valueOrDash(aboutInfo.piRuntime.bundled.version)} · ${valueOrDash(aboutInfo.piRuntime.bundled.path)}`
                  : "Loading…"}
              </dd>
            </div>
          </dl>
        </section>

        <section className="about-section" aria-labelledby="about-runtime-tools-title">
          <h3 id="about-runtime-tools-title" className="app-settings-section-title">
            Runtime CLI tools
          </h3>
          {tools ? (
            <div className="about-runtime-groups" role="group" aria-label="Runtime CLI tools">
              {groupRuntimeTools(tools).map((group) => (
                <div className="about-runtime-group" key={group.id} data-runtime-group={group.id}>
                  <h4 className="about-runtime-group-title">{group.title}</h4>
                  <dl className="about-grid about-grid-compact">
                    {group.tools.map((presentation) => (
                      <div
                        className="about-grid-span"
                        key={presentation.tool.id}
                        data-runtime-tool={presentation.tool.id}
                      >
                        <dt>{presentation.tool.label}</dt>
                        <dd>{formatRuntimeTool(presentation)}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
          ) : (
            <p role="status">
              {toolError
                ? `Runtime CLI tools unavailable: ${toolError}`
                : "Loading runtime CLI tools…"}
            </p>
          )}
        </section>

        <section className="about-section" aria-labelledby="about-diagnostics-title">
          <div className="about-section-heading-row">
            <h3 id="about-diagnostics-title" className="app-settings-section-title">
              Diagnostics
            </h3>
            {startupWarnings.length > 0 && (
              <span className="about-diagnostics-meta">
                {`${startupWarnings.length} startup warning${startupWarnings.length === 1 ? "" : "s"}`}
              </span>
            )}
          </div>
          <div id="about-diagnostics-body" className="about-diagnostics-panel">
            {startupWarnings.length > 0 && (
              <div className="about-startup-diagnostics" aria-label="Startup diagnostics">
                <div className="about-startup-diagnostics-summary">
                  <strong>Startup warnings captured</strong>
                  <span>
                    Warning-only readiness findings do not block startup, but remain available here
                    after the setup wizard closes.
                  </span>
                </div>
                {startupWarnings.map((warning) => (
                  <article
                    key={`${warning.source}:${warning.id}`}
                    className="about-startup-warning"
                  >
                    <div className="about-startup-warning-heading">
                      <strong>{warning.title}</strong>
                      <span>{warning.status}</span>
                    </div>
                    <p>{warning.explanation}</p>
                    {warningDetails(warning).length ? (
                      <ul>
                        {warningDetails(warning).map((detail) => (
                          <li key={detail}>{detail}</li>
                        ))}
                      </ul>
                    ) : null}
                  </article>
                ))}
              </div>
            )}
            <pre className="about-diagnostics">{diagnosticSummary || "Loading diagnostics…"}</pre>
          </div>
        </section>

        <div className="artifact-actions modal-actions">
          <span className="about-copy-status modal-actions-meta" role="status">
            {copyStatus === "copied"
              ? "Copied diagnostics"
              : copyStatus === "failed"
                ? "Copy failed"
                : ""}
          </span>
          <button
            className="secondary-button compact-button"
            disabled={!diagnosticSummary}
            onClick={() => void copyDiagnostics()}
          >
            Copy diagnostics
          </button>
          <button className="secondary-button compact-button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
