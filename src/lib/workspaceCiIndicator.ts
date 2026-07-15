import type { WorkspaceCiMonitorRecord } from "../types";
import { classifyLocalHarnessCheck } from "./localCiHistoryPolicy";

type WorkspaceCiIndicatorNavigationTarget = {
  kind: "current-run" | "repository-actions";
  url: string;
  label: "Open current run" | "Open repository Actions";
};

type WorkspaceCiIndicatorRepairTarget = {
  kind: "local-harness-repair";
  label: "Start local harness Check repair session";
};

export type WorkspaceCiIndicatorView = {
  state: WorkspaceCiMonitorRecord["state"];
  label: string;
  tone: "success" | "pending" | "danger" | "warning" | "unknown";
  ariaLabel: string;
  tooltip: string;
  clickable: boolean;
  navigationTarget: WorkspaceCiIndicatorNavigationTarget | null;
  repairTarget: WorkspaceCiIndicatorRepairTarget | null;
};

const EMPTY_RECORD: WorkspaceCiMonitorRecord = {
  source: "local-harness",
  repository: null,
  branch: "selected workspace",
  state: "unknown",
  summary: "Local harness check status unknown",
  checkedAt: "",
  runId: null,
  runName: null,
  runUrl: null,
  headSha: null,
  failingChecks: [],
  pendingChecks: [],
  error: null,
};

function checkNames(record: WorkspaceCiMonitorRecord): string {
  const failing = record.failingChecks.map((check) => check.name);
  const pending = record.pendingChecks.map((check) => check.name);
  const names = [...failing, ...pending];
  return names.length > 0 ? names.join(", ") : "—";
}

function runName(record: WorkspaceCiMonitorRecord): string {
  if (record.runName && record.runId) return `${record.runName} #${record.runId}`;
  if (record.runName) return record.runName;
  if (record.runId) return `Run #${record.runId}`;
  return "—";
}

function repositoryActionsUrl(repository: string | null): string | null {
  const slug = repository?.trim();
  if (!slug || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(slug)) return null;
  return `https://github.com/${slug}/actions`;
}

function navigationTarget(
  record: WorkspaceCiMonitorRecord,
): WorkspaceCiIndicatorNavigationTarget | null {
  if (record.source === "local-harness") return null;

  if (record.state === "pending" && record.runUrl) {
    return { kind: "current-run", url: record.runUrl, label: "Open current run" };
  }

  if (record.state !== "pending") {
    const actionsUrl = repositoryActionsUrl(record.repository);
    if (actionsUrl) {
      return { kind: "repository-actions", url: actionsUrl, label: "Open repository Actions" };
    }
  }

  return null;
}

function repairTarget(record: WorkspaceCiMonitorRecord): WorkspaceCiIndicatorRepairTarget | null {
  if (record.source !== "local-harness") return null;
  if (record.state !== "failed" && record.state !== "unavailable") return null;
  const classification = classifyLocalHarnessCheck(record);
  if (classification && !classification.actionable) return null;
  return { kind: "local-harness-repair", label: "Start local harness Check repair session" };
}

export function describeWorkspaceCiIndicator(
  record: WorkspaceCiMonitorRecord | null,
): WorkspaceCiIndicatorView {
  const source = record ?? EMPTY_RECORD;
  const labelByState: Record<WorkspaceCiMonitorRecord["state"], string> = {
    passed: "CI ✓",
    pending: "CI …",
    failed: "CI !",
    unavailable: "CI —",
    unknown: "CI ?",
  };
  const toneByState: Record<WorkspaceCiMonitorRecord["state"], WorkspaceCiIndicatorView["tone"]> = {
    passed: "success",
    pending: "pending",
    failed: "danger",
    unavailable: "warning",
    unknown: "unknown",
  };

  const sourceLabel =
    source.source === "local-harness" ? "Local harness check" : "Harness/control CI";
  const locationLine =
    source.source === "local-harness"
      ? `Workspace: ${source.branch || "selected workspace"}`
      : `Repository/branch: ${[
          source.repository ?? "repository unknown",
          source.branch || "branch unknown",
        ]
          .filter(Boolean)
          .join("@")}`;
  const detailsLine =
    source.source === "local-harness"
      ? `Checks: ${checkNames(source)}`
      : `Run/check: ${runName(source)} · ${checkNames(source)}`;
  const classification = classifyLocalHarnessCheck(source);
  const recoverableLocalNoise = Boolean(
    classification && !classification.actionable && source.state !== "passed",
  );
  const target = navigationTarget(source);
  const repair = repairTarget(source);
  const navigationLine = target
    ? `Navigation: ${target.label}: ${target.url}`
    : "Navigation: No navigation target available";
  const repairLine = repair ? `Repair: ${repair.label}` : null;
  const tooltip = [
    `${sourceLabel}: ${source.summary}`,
    locationLine,
    `Checked: ${source.checkedAt || "not checked yet"}`,
    detailsLine,
    classification
      ? `Local Check category: ${classification.severity} · ${classification.signature}`
      : null,
    classification ? `Operator action: ${classification.operatorAction}` : null,
    source.error ? `Error: ${source.error}` : null,
    navigationLine,
    repairLine,
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");

  return {
    state: source.state,
    label: recoverableLocalNoise ? "CI ⚠" : labelByState[source.state],
    tone: recoverableLocalNoise ? "warning" : toneByState[source.state],
    ariaLabel: `${sourceLabel} ${source.state}: ${source.summary}`,
    tooltip,
    clickable: Boolean(target || repair),
    navigationTarget: target,
    repairTarget: repair,
  };
}
