import type { WorkspaceCiMonitorRecord } from "../types";

export type WorkspaceCiIndicatorView = {
  state: WorkspaceCiMonitorRecord["state"];
  label: string;
  tone: "muted" | "pending" | "danger" | "warning" | "unknown";
  ariaLabel: string;
  tooltip: string;
  clickable: boolean;
};

const EMPTY_RECORD: WorkspaceCiMonitorRecord = {
  source: "harness-control",
  repository: null,
  branch: "main",
  state: "unknown",
  summary: "Harness/control CI status unknown",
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
    passed: "muted",
    pending: "pending",
    failed: "danger",
    unavailable: "warning",
    unknown: "unknown",
  };

  const repoBranch = [source.repository ?? "repository unknown", source.branch || "branch unknown"]
    .filter(Boolean)
    .join("@");
  const openRun = source.runUrl ? source.runUrl : "No run URL available";
  const tooltip = [
    `Harness/control CI: ${source.summary}`,
    `Repository/branch: ${repoBranch}`,
    `Checked: ${source.checkedAt || "not checked yet"}`,
    `Run/check: ${runName(source)} · ${checkNames(source)}`,
    source.error ? `Error: ${source.error}` : null,
    `Open run: ${openRun}`,
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");

  return {
    state: source.state,
    label: labelByState[source.state],
    tone: toneByState[source.state],
    ariaLabel: `Harness/control CI ${source.state}: ${source.summary}`,
    tooltip,
    clickable: Boolean(source.runUrl),
  };
}
