import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../store/store";
import {
  getAboutInfo,
  getRuntimeCliTools,
  type AboutInfo,
  type RuntimeToolDiagnostic,
} from "../services/about";
import {
  cleanupStalePiRpcChildren,
  getMemorySnapshot,
  openWorkspacePathInDefaultApp,
  restartAppForMemoryReclaim,
} from "../services/workspace";
import { getLatestStartupDiagnostics } from "../lib/startupDiagnostics";
import { formatWorkspaceSelectionDiagnostics } from "../lib/workspaceSelectionDiagnostics";
import {
  buildMemoryDiagnosticExport,
  getMemoryDiagnosticDomStats,
  getMemoryDiagnosticLifecycleStats,
} from "../lib/memoryDiagnosticExport";
import { getUiResponsivenessProfilerSummary } from "../lib/uiResponsivenessProfiler";
import { getWebviewOriginIdentity } from "../lib/webviewOrigin";
import type { StartupReadinessWarning } from "../lib/startupReadiness";
import { useAppSelector } from "../store/hooks";
import { selectOpenTabs } from "../store/selectors/tabsSelectors";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";
import {
  classifyWebContentMemoryPressure,
  type WebContentMemoryPressure,
} from "../lib/webContentMemoryPressure";

const APP_SHORTCUTS = [
  { keys: "⌘1", action: "Toggle Sidebar Tasks" },
  { keys: "⌘2", action: "Toggle Sidebar Files" },
  { keys: "⌘3", action: "Toggle Sidebar Diff" },
  { keys: "⌘4", action: "Toggle Sidebar AI Sessions" },
  { keys: "⌘5", action: "Open the live cockpit" },
  { keys: "⌘6", action: "Open the Kanban board" },
  { keys: "⌘E", action: "Open Recent files" },
  { keys: "⌘⇧N", action: "New AI Session" },
];

function valueOrDash(value: string | null | undefined) {
  return value && value.trim() ? value : "—";
}

function warningDetails(warning: StartupReadinessWarning) {
  return [
    warning.outputSummary ? `Details: ${warning.outputSummary}` : null,
    warning.remediationCommand ? `Remediation: ${warning.remediationCommand}` : null,
    warning.docsUrl ? `Docs: ${warning.docsUrl}` : null,
    warning.command ? `Command: ${warning.command}` : null,
  ].filter((detail): detail is string => Boolean(detail));
}

function buildDiagnosticSummary(
  info: AboutInfo,
  repoPath: string | null,
  startupWarnings: StartupReadinessWarning[],
  tools: RuntimeToolDiagnostic[] | null,
  toolError: string | null,
) {
  const startupWarningLines = startupWarnings.length
    ? startupWarnings.flatMap((warning) => [
        `Startup warning: ${warning.title} [${warning.status}]`,
        `  ${warning.explanation}`,
        ...warningDetails(warning).map((detail) => `  ${detail}`),
      ])
    : ["Startup warnings: none captured"];

  return [
    `${info.appName} ${info.version}`,
    `Build mode: ${info.buildMode}`,
    `Commit: ${valueOrDash(info.commitSha)}`,
    `Workspace: ${valueOrDash(info.workspaceRoot)}`,
    `Repo: ${valueOrDash(repoPath)}`,
    `Dev instance: ${valueOrDash(info.devInstanceId)}`,
    `Dev port: ${valueOrDash(info.devPort)}`,
    `Bridge port: ${valueOrDash(info.devBridgePort)}`,
    `Runtime: ${info.os}/${info.arch} pid ${info.pid}`,
    `Pi runtime: ${info.piRuntime.activeSource}`,
    `Bundled Pi: ${valueOrDash(info.piRuntime.bundled.version)} at ${valueOrDash(info.piRuntime.bundled.path)}`,
    "Runtime CLI tools:",
    ...(tools
      ? tools.map((tool) => `${tool.label}: ${formatRuntimeTool(tool)}`)
      : [toolError ? `Unavailable: ${toolError}` : "Loading…"]),
    ...startupWarningLines,
    formatWorkspaceSelectionDiagnostics(info.workspaceSelectionDiagnostics),
  ].join("\n");
}

function formatRuntimeTool(tool: RuntimeToolDiagnostic) {
  return `${tool.source} · ${tool.status} · ${valueOrDash(tool.version)} · ${valueOrDash(tool.path)}${tool.reason ? ` — ${tool.reason}` : ""}`;
}

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const [tools, setTools] = useState<RuntimeToolDiagnostic[] | null>(null);
  const [toolError, setToolError] = useState<string | null>(null);
  const [aboutInfo, setAboutInfo] = useState<AboutInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const [memoryCopyStatus, setMemoryCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const [memoryReclaimStatus, setMemoryReclaimStatus] = useState<
    "idle" | "confirming" | "checking" | "blocked" | "restarting" | "failed"
  >("idle");
  const store = useStore<RootState>();
  const reclaimAttempt = useRef(0);
  const reclaimInFlight = useRef(false);
  const [memoryReclaimError, setMemoryReclaimError] = useState<string | null>(null);
  useEffect(
    () => () => {
      reclaimAttempt.current += 1;
    },
    [],
  );
  const [memoryPressure, setMemoryPressure] = useState<WebContentMemoryPressure | null>(null);
  const [stalePiCleanupSummary, setStalePiCleanupSummary] = useState<string | null>(null);
  const startupDiagnostics = getLatestStartupDiagnostics();
  const startupWarnings = startupDiagnostics.warnings;
  const workspaceSummary = useAppSelector((s) => s.workspace.summary);
  const piRpcSessions = useAppSelector((s) => s.piRpc.sessions);
  const registeredCockpitSessionIds = useAppSelector((s) => s.harness.piRpcSessionIds);
  const harnessSessionActivity = useAppSelector((s) => s.harness.sessionActivity);
  const cockpitSessionRecords = useAppSelector((s) => s.sessions.byId);
  const diffRecordIds = useAppSelector((s) => s.diffRecords.order);
  const diffSessionIndex = useAppSelector((s) => s.diffRecords.bySessionId);
  const repoPath = workspaceSummary?.repos.find((repo) => repo.name === "pivan")?.path ?? null;

  useEffect(() => {
    let cancelled = false;
    void getAboutInfo()
      .then((info) => {
        if (!cancelled) {
          setAboutInfo(info);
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
        ? buildDiagnosticSummary(aboutInfo, repoPath, startupWarnings, tools, toolError)
        : "",
    [aboutInfo, repoPath, startupWarnings, tools, toolError],
  );

  async function copyDiagnostics() {
    if (!diagnosticSummary || !navigator.clipboard) {
      setCopyStatus("failed");
      return;
    }
    try {
      await navigator.clipboard.writeText(diagnosticSummary);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }

  function currentLifecycleStats() {
    return getMemoryDiagnosticLifecycleStats({
      piRpcSessions,
      registeredCockpitSessionIds,
      harnessSessionActivity,
      cockpitSessionRecords,
      diffRecordIds,
      diffSessionIndex,
    });
  }

  async function buildCurrentMemoryExport(generatedVia: "about-dialog" | "script") {
    if (!aboutInfo) throw new Error("About info is not loaded");
    const lifecycle = currentLifecycleStats();
    const memory = await getMemorySnapshot();
    return buildMemoryDiagnosticExport({
      about: aboutInfo,
      memory,
      dom: getMemoryDiagnosticDomStats(lifecycle),
      profiler: getUiResponsivenessProfilerSummary(15),
      webview: getWebviewOriginIdentity(window.location),
      generatedVia,
      profilerLimit: 15,
    });
  }

  async function copyMemoryDiagnostics() {
    if (!aboutInfo || !navigator.clipboard) {
      setMemoryCopyStatus("failed");
      return;
    }
    try {
      const report = await buildCurrentMemoryExport("about-dialog");
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      setMemoryCopyStatus("copied");
    } catch {
      setMemoryCopyStatus("failed");
    }
  }

  function cancelReclaim() {
    reclaimAttempt.current += 1;
    reclaimInFlight.current = false;
    setMemoryReclaimStatus("idle");
  }

  function closeDialog() {
    cancelReclaim();
    onClose();
  }

  function currentPressure(snapshot: Awaited<ReturnType<typeof getMemorySnapshot>>) {
    const state = store.getState();
    return classifyWebContentMemoryPressure({
      snapshot,
      piRpcSessions: state.piRpc.sessions,
      registeredCockpitSessionIds: state.harness.piRpcSessionIds,
      openTabs: selectOpenTabs(state),
    });
  }

  async function reclaimWebContentMemory() {
    if (memoryReclaimStatus !== "confirming" || reclaimInFlight.current) return;
    if (!aboutInfo) {
      setMemoryReclaimStatus("failed");
      return;
    }
    reclaimInFlight.current = true;
    const attempt = ++reclaimAttempt.current;
    setMemoryReclaimStatus("checking");
    setMemoryReclaimError(null);
    setStalePiCleanupSummary(null);
    try {
      let snapshot = await getMemorySnapshot();
      if (attempt !== reclaimAttempt.current) return;
      let pressure = currentPressure(snapshot);
      if (!pressure.safeToRestart && pressure.stalePiChildCleanupCandidateCount > 0) {
        const cleanup = await cleanupStalePiRpcChildren(
          snapshot.processes.directPiChildren.map((summary) => summary.pid),
        );
        if (attempt !== reclaimAttempt.current) return;
        snapshot = await getMemorySnapshot();
        if (attempt !== reclaimAttempt.current) return;
        pressure = currentPressure(snapshot);
        setStalePiCleanupSummary(
          `Stale Pi child cleanup signaled ${cleanup.signaledCount}; ${cleanup.remainingCount} still present after resnapshot.`,
        );
      }
      setMemoryPressure(pressure);
      if (!pressure.safeToRestart) {
        setMemoryReclaimStatus("blocked");
        return;
      }
      setMemoryReclaimStatus("restarting");
      await restartAppForMemoryReclaim();
    } catch (error) {
      if (attempt !== reclaimAttempt.current) return;
      setMemoryReclaimError(error instanceof Error ? error.message : String(error));
      setMemoryReclaimStatus("failed");
    } finally {
      if (attempt === reclaimAttempt.current) reclaimInFlight.current = false;
    }
  }

  function openLocalPath(path: string | null | undefined) {
    if (!path) return;
    void openWorkspacePathInDefaultApp(path);
  }

  const releaseNotesPath = repoPath ? `${repoPath}/RELEASE_NOTES.md` : null;

  useModalEscapeClose(closeDialog);

  return (
    <div className="modal-backdrop" onClick={closeDialog} role="presentation">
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
              <div className="about-grid-span">
                <dt>Commit</dt>
                <dd>{aboutInfo ? valueOrDash(aboutInfo.commitSha) : "Loading…"}</dd>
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
                <dd>{aboutInfo ? valueOrDash(aboutInfo.workspaceRoot) : "Loading…"}</dd>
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
            <dl className="about-grid about-grid-compact" aria-label="Runtime CLI tools">
              {tools.map((tool) => (
                <div className="about-grid-span" key={tool.id} data-runtime-tool={tool.id}>
                  <dt>{tool.label}</dt>
                  <dd>{formatRuntimeTool(tool)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p role="status">
              {toolError
                ? `Runtime CLI tools unavailable: ${toolError}`
                : "Loading runtime CLI tools…"}
            </p>
          )}
        </section>

        <section className="about-section" aria-labelledby="about-links-title">
          <h3 id="about-links-title" className="app-settings-section-title">
            Links
          </h3>
          <div className="about-link-row">
            <button
              className="secondary-button compact-button"
              disabled={!releaseNotesPath}
              onClick={() => openLocalPath(releaseNotesPath)}
            >
              Release notes
            </button>
          </div>
        </section>

        <section className="about-section" aria-labelledby="about-diagnostics-title">
          <div className="about-section-heading-row">
            <h3 id="about-diagnostics-title" className="app-settings-section-title">
              Diagnostics
            </h3>
            <span className="about-diagnostics-meta">
              {startupWarnings.length
                ? `${startupWarnings.length} startup warning${startupWarnings.length === 1 ? "" : "s"}`
                : "No startup warnings"}
            </span>
          </div>
          <div id="about-diagnostics-body" className="about-diagnostics-panel">
            <div
              className={`about-startup-diagnostics${startupWarnings.length ? "" : " is-clear"}`}
              aria-label="Startup diagnostics"
            >
              <div className="about-startup-diagnostics-summary">
                <strong>
                  {startupWarnings.length
                    ? "Startup warnings captured"
                    : "No startup warnings captured"}
                </strong>
                <span>
                  Warning-only readiness findings do not block startup, but remain available here
                  after the setup wizard closes.
                </span>
              </div>
              {startupWarnings.map((warning) => (
                <article key={`${warning.source}:${warning.id}`} className="about-startup-warning">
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
            <pre className="about-diagnostics">{diagnosticSummary || "Loading diagnostics…"}</pre>
          </div>
        </section>

        {memoryReclaimStatus === "confirming" && (
          <section
            className="about-section"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="memory-reclaim-title"
            aria-describedby="memory-reclaim-description"
          >
            <h2 id="memory-reclaim-title">Restart to free WebContent memory?</h2>
            <p id="memory-reclaim-description">
              Pivan will check for active work, clean up safely stale Pi children, then restart to
              replace WebContent. Your selected workspace is kept. No cleanup or restart occurs
              until you confirm.
            </p>
            <button className="secondary-button" onClick={cancelReclaim} autoFocus>
              Cancel restart
            </button>
            <button className="primary-button" onClick={reclaimWebContentMemory}>
              Restart Pivan
            </button>
          </section>
        )}
        <div className="artifact-actions modal-actions">
          <span className="about-copy-status modal-actions-meta" role="status">
            {memoryReclaimStatus === "checking"
              ? "Checking reclaim safety…"
              : memoryReclaimStatus === "blocked"
                ? [memoryPressure?.reason, stalePiCleanupSummary].filter(Boolean).join(" ")
                : memoryReclaimStatus === "restarting"
                  ? "Restarting Pivan to reclaim WebContent memory…"
                  : memoryReclaimStatus === "failed"
                    ? `Memory reclaim failed: ${memoryReclaimError ?? "About details unavailable"}`
                    : memoryCopyStatus === "copied"
                      ? "Copied memory export"
                      : memoryCopyStatus === "failed"
                        ? "Memory export failed"
                        : copyStatus === "copied"
                          ? "Copied diagnostics"
                          : copyStatus === "failed"
                            ? "Copy failed"
                            : (memoryPressure?.reason ?? "")}
          </span>
          <button
            className="secondary-button compact-button"
            disabled={
              !aboutInfo ||
              memoryReclaimStatus === "confirming" ||
              memoryReclaimStatus === "checking" ||
              memoryReclaimStatus === "restarting"
            }
            onClick={() => setMemoryReclaimStatus("confirming")}
            title="Restart Pivan only when no sessions, dirty tabs, or live Pi children are active. This releases the old WebContent process."
          >
            Free WebContent memory
          </button>
          <button
            className="secondary-button compact-button"
            disabled={!aboutInfo}
            onClick={copyMemoryDiagnostics}
          >
            Copy memory export
          </button>
          <button
            className="secondary-button compact-button"
            disabled={!diagnosticSummary}
            onClick={copyDiagnostics}
          >
            Copy diagnostics
          </button>
          <button className="secondary-button compact-button" onClick={closeDialog}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
