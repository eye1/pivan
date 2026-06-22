import { useEffect, useMemo, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { getAboutInfo, type AboutInfo } from "../services/about";
import { openWorkspacePathInDefaultApp } from "../services/workspace";
import { useAppSelector } from "../store/hooks";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";

const REPO_URL = "https://github.com/spletnik/repohub-gui";
const LATEST_RELEASE_URL = "https://github.com/spletnik/repohub-gui/releases/latest";

const APP_SHORTCUTS = [
  { keys: "⌘1", action: "Toggle Sidebar Tasks" },
  { keys: "⌘2", action: "Toggle Sidebar Files" },
  { keys: "⌘3", action: "Toggle Sidebar Diff" },
  { keys: "⌘4", action: "Toggle Sidebar Pi Sessions" },
  { keys: "⌘5", action: "Open the live cockpit" },
  { keys: "⌘6", action: "Open the Kanban board" },
  { keys: "⌘E", action: "Open Recent files" },
  { keys: "⌘⇧E", action: "Open Recent AI messages; press again to include thinking" },
  { keys: "⌘⇧T", action: "Create task" },
  { keys: "⌘⇧N", action: "New Pi Session" },
  { keys: "⌘⇧D", action: "Start or stop dictation" },
];

function valueOrDash(value: string | null | undefined) {
  return value && value.trim() ? value : "—";
}

function buildDiagnosticSummary(info: AboutInfo, repoPath: string | null) {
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
  ].join("\n");
}

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const [aboutInfo, setAboutInfo] = useState<AboutInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const workspaceSummary = useAppSelector((s) => s.workspace.summary);
  const repoPath =
    workspaceSummary?.repos.find((repo) => repo.name === "repohub-gui")?.path ?? null;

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

  const diagnosticSummary = useMemo(
    () => (aboutInfo ? buildDiagnosticSummary(aboutInfo, repoPath) : ""),
    [aboutInfo, repoPath],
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

  function openLocalPath(path: string | null | undefined) {
    if (!path) return;
    void openWorkspacePathInDefaultApp(path);
  }

  const docsPath = repoPath ? `${repoPath}/docs/repohub-gui-overview.md` : null;
  const releaseNotesPath = repoPath ? `${repoPath}/RELEASE_NOTES.md` : null;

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
              RepoHub
            </div>
            <p className="about-tagline">
              Desktop cockpit for markdown task state, Pi RPC sessions, git diffs, and Kanban runs.
            </p>
          </div>
        </div>

        {loadError ? (
          <div className="inline-error">About details unavailable: {loadError}</div>
        ) : null}

        <div className="about-section-grid">
          <section className="about-section" aria-labelledby="about-build-title">
            <h3 id="about-build-title" className="app-settings-section-title">
              Build
            </h3>
            <dl className="about-grid about-grid-compact">
              <div>
                <dt>Version</dt>
                <dd>{aboutInfo ? aboutInfo.version : "Loading…"}</dd>
              </div>
              <div>
                <dt>Mode</dt>
                <dd>{aboutInfo ? aboutInfo.buildMode : "Loading…"}</dd>
              </div>
              <div>
                <dt>Commit</dt>
                <dd>{aboutInfo ? valueOrDash(aboutInfo.commitSha) : "Loading…"}</dd>
              </div>
              <div>
                <dt>Runtime</dt>
                <dd>
                  {aboutInfo
                    ? `${aboutInfo.os}/${aboutInfo.arch} · pid ${aboutInfo.pid}`
                    : "Loading…"}
                </dd>
              </div>
            </dl>
          </section>

          <section className="about-section" aria-labelledby="about-workspace-title">
            <h3 id="about-workspace-title" className="app-settings-section-title">
              Workspace
            </h3>
            <dl className="about-grid about-grid-compact">
              <div>
                <dt>Harness root</dt>
                <dd>{aboutInfo ? valueOrDash(aboutInfo.workspaceRoot) : "Loading…"}</dd>
              </div>
              <div>
                <dt>RepoHub repo</dt>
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

        <section className="about-section" aria-labelledby="about-links-title">
          <h3 id="about-links-title" className="app-settings-section-title">
            Links
          </h3>
          <div className="about-link-row">
            <button
              className="secondary-button compact-button"
              onClick={() => void openUrl(REPO_URL)}
            >
              GitHub repo
            </button>
            <button
              className="secondary-button compact-button"
              onClick={() => void openUrl(LATEST_RELEASE_URL)}
            >
              Latest release
            </button>
            <button
              className="secondary-button compact-button"
              disabled={!docsPath}
              onClick={() => openLocalPath(docsPath)}
            >
              Overview doc
            </button>
            <button
              className="secondary-button compact-button"
              disabled={!releaseNotesPath}
              onClick={() => openLocalPath(releaseNotesPath)}
            >
              Release notes
            </button>
            <button
              className="secondary-button compact-button"
              disabled={!aboutInfo?.workspaceRoot}
              onClick={() => openLocalPath(aboutInfo?.workspaceRoot)}
            >
              Workspace folder
            </button>
          </div>
        </section>

        <section className="about-section" aria-labelledby="about-diagnostics-title">
          <div className="about-section-heading-row">
            <h3 id="about-diagnostics-title" className="app-settings-section-title">
              Diagnostics
            </h3>
            <button
              className="secondary-button compact-button about-diagnostics-toggle"
              type="button"
              aria-expanded={diagnosticsOpen}
              aria-controls="about-diagnostics-body"
              onClick={() => setDiagnosticsOpen((isOpen) => !isOpen)}
            >
              {diagnosticsOpen ? "Hide diagnostics" : "View diagnostics"}
            </button>
          </div>
          {diagnosticsOpen ? (
            <pre id="about-diagnostics-body" className="about-diagnostics">
              {diagnosticSummary || "Loading diagnostics…"}
            </pre>
          ) : (
            <p id="about-diagnostics-body" className="about-diagnostics-hint">
              Diagnostics are collapsed by default. Use View diagnostics to inspect them, or copy
              them from the footer.
            </p>
          )}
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
            onClick={copyDiagnostics}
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
