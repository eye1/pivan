import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import type { PiReadinessReport, PrerequisiteCheckResult } from "../../../shared/onboarding";
import { formatError } from "../../../lib/format";
import { runPiReadinessCheck } from "../../../services/piReadiness";

function statusLabel(status: PrerequisiteCheckResult["status"]) {
  switch (status) {
    case "passed":
      return "Passed";
    case "failed":
      return "Needs action";
    case "warning":
      return "Warning";
    case "pending":
      return "Pending";
  }
}

function readinessLabel(status: PiReadinessReport["status"]) {
  switch (status) {
    case "ready":
      return "Ready";
    case "degraded":
      return "Degraded";
    case "missing":
      return "Pi missing";
    case "rpc-failed":
      return "RPC failed";
    case "no-model":
      return "Model setup needed";
    case "unknown":
      return "Unknown";
  }
}

function copyText(text: string | null) {
  if (!text || !navigator.clipboard) return;
  void navigator.clipboard.writeText(text);
}

function PiReadinessCheckCard({ check }: { check: PrerequisiteCheckResult }) {
  const hasDetails = Boolean(check.command || check.outputSummary);
  const detailsOpen = check.status !== "passed";

  return (
    <article className={`workspace-check-card pi-readiness-check ${check.status}`}>
      <header>
        <div>
          <h4>{check.title}</h4>
          <p>{check.explanation}</p>
        </div>
        <span className={`workspace-check-status ${check.status}`}>
          {statusLabel(check.status)}
        </span>
      </header>
      {hasDetails ? (
        <details className="workspace-check-details" open={detailsOpen}>
          <summary>{detailsOpen ? "Command output" : "Check details"}</summary>
          {check.command ? (
            <div className="workspace-check-command">
              <span>Check</span>
              <code>{check.command}</code>
            </div>
          ) : null}
          {check.outputSummary ? <pre>{check.outputSummary}</pre> : null}
        </details>
      ) : null}
      <div className="workspace-check-actions">
        {check.remediationCommand ? (
          <button
            type="button"
            className="secondary-button"
            onClick={() => copyText(check.remediationCommand)}
          >
            Copy next action
          </button>
        ) : null}
        {check.docsUrl ? (
          <button
            type="button"
            className="secondary-button"
            onClick={() => void openUrl(check.docsUrl!)}
          >
            Open docs
          </button>
        ) : null}
      </div>
    </article>
  );
}

type PiReadinessPanelProps = {
  report?: PiReadinessReport | null;
  busy?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onOpenPiLogin?: () => void;
};

export function PiReadinessPanel({
  report: controlledReport,
  busy: controlledBusy,
  error: controlledError,
  onRetry,
  onOpenPiLogin,
}: PiReadinessPanelProps = {}) {
  const controlled =
    controlledReport !== undefined || controlledBusy !== undefined || onRetry !== undefined;
  const [localReport, setLocalReport] = useState<PiReadinessReport | null>(null);
  const [localBusy, setLocalBusy] = useState(true);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (controlled) return;
    let cancelled = false;
    void runPiReadinessCheck()
      .then((nextReport) => {
        if (!cancelled) setLocalReport(nextReport);
      })
      .catch((readinessError: unknown) => {
        if (!cancelled) setLocalError(formatError(readinessError, "check Pi readiness"));
      })
      .finally(() => {
        if (!cancelled) setLocalBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [controlled]);

  const report = controlledReport !== undefined ? controlledReport : localReport;
  const busy = controlledBusy !== undefined ? controlledBusy : localBusy;
  const error = controlledError !== undefined ? controlledError : localError;

  const refresh = async () => {
    if (onRetry) {
      onRetry();
      return;
    }
    setLocalBusy(true);
    setLocalError(null);
    try {
      setLocalReport(await runPiReadinessCheck());
    } catch (readinessError) {
      setLocalError(formatError(readinessError, "check Pi readiness"));
    } finally {
      setLocalBusy(false);
    }
  };

  const requiredFailures = report?.checks.filter(
    (check) => check.severity === "required" && check.status === "failed",
  ).length;
  const authCheck = report?.checks.find((check) => check.id === "pi-auth");
  const shouldOfferLogin = Boolean(
    onOpenPiLogin &&
    report &&
    (report.status === "no-model" || (authCheck && authCheck.status !== "passed")),
  );

  return (
    <section className="pi-readiness-panel" aria-label="Pi readiness status">
      <div className="pi-readiness-header">
        <div>
          <div className="workspace-setup-eyebrow">Pi readiness</div>
          <h3>AI session readiness</h3>
          <p>
            Read-only checks verify the active Pi runtime, external Node, RPC startup, model catalog
            availability, local provider authentication, and beginner next actions before you start
            a Pivan AI session.
          </p>
        </div>
        <button type="button" className="secondary-button" onClick={refresh} disabled={busy}>
          {busy ? "Checking…" : "Retry Pi checks"}
        </button>
      </div>

      {error ? <div className="workspace-setup-message warning">{error}</div> : null}

      {report ? (
        <>
          <div className={`pi-readiness-summary ${report.status}`}>
            <span>{readinessLabel(report.status)}</span>
            <p>{report.summary}</p>
          </div>
          <dl className="pi-readiness-facts">
            <div>
              <dt>Active Pi source</dt>
              <dd>{report.activePiSource ?? "bundled"}</dd>
            </div>
            <div>
              <dt>Active Pi path</dt>
              <dd>{report.piPath ?? "Not found"}</dd>
            </div>
            <div>
              <dt>Active Pi version</dt>
              <dd>{report.version ?? "Unknown"}</dd>
            </div>
            <div>
              <dt>Bundled Pi</dt>
              <dd>{report.bundledPiVersion ?? report.bundledPiPath ?? "Not found"}</dd>
            </div>
            <div>
              <dt>System Pi</dt>
              <dd>{report.systemPiVersion ?? report.systemPiPath ?? "Not found"}</dd>
            </div>
            <div>
              <dt>External Node</dt>
              <dd>{report.nodeVersion ?? report.nodePath ?? "Not found"}</dd>
            </div>
            <div>
              <dt>Model catalog</dt>
              <dd>{report.modelCount}</dd>
            </div>
            <div>
              <dt>Default model</dt>
              <dd>{report.selectedModel ?? "Not configured"}</dd>
            </div>
            <div>
              <dt>Pi config</dt>
              <dd>{report.agentDir}</dd>
            </div>
            <div>
              <dt>npm</dt>
              <dd>{report.npmRuntimeRole ?? "Not required for GUI RPC runtime"}</dd>
            </div>
          </dl>

          {requiredFailures ? (
            <div className="workspace-setup-message warning">
              {requiredFailures} required Pi check{requiredFailures === 1 ? "" : "s"} need action.
            </div>
          ) : null}

          {shouldOfferLogin ? (
            <div className="pi-readiness-login-cta workspace-setup-message warning">
              <div>
                <strong>Pi login or model setup needed</strong>
                <p>
                  Open Pivan's Pi login dialog to use Pi-owned provider authentication. Pivan never
                  displays stored credentials, and readiness refreshes after login, cancel, or
                  failure.
                </p>
              </div>
              <button type="button" className="primary-button" onClick={onOpenPiLogin}>
                Open Pi login
              </button>
            </div>
          ) : null}

          {report.smokeCommand ? (
            <div className="pi-readiness-smoke">
              <div>
                <strong>Optional non-mutating smoke</strong>
                <p>
                  Copy this terminal command only when you want Pi to perform a safe prompt check.
                </p>
              </div>
              <code>{report.smokeCommand}</code>
              <button
                type="button"
                className="secondary-button"
                onClick={() => copyText(report.smokeCommand)}
              >
                Copy smoke
              </button>
            </div>
          ) : null}

          <div className="pi-readiness-check-grid">
            {report.checks.map((check) => (
              <PiReadinessCheckCard key={check.id} check={check} />
            ))}
          </div>

          {report.setupLog.length ? (
            <details className="workspace-setup-log">
              <summary>Pi readiness log</summary>
              <ul>
                {report.setupLog.map((entry) => (
                  <li key={entry}>{entry}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      ) : busy ? (
        <div className="workspace-setup-message">Checking Pi readiness…</div>
      ) : null}
    </section>
  );
}
