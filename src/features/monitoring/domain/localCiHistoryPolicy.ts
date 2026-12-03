import { WORKSPACE_SCRATCH_DIR } from "../../../shared/workspaceScratch";
import type { WorkspaceCiMonitorRecord } from "../../../shared/monitoring";

type LocalCiHistorySeverity =
  | "actionable failure"
  | "recoverable warning"
  | "ignored scratch"
  | "history integrity"
  | "recovery";

export type LocalCiHistoryCategory = {
  id:
    | "actionable-failure"
    | "active-task-lock-warning"
    | "active-schema-drift-warning"
    | "generated-progress-drift"
    | "local-check-runtime-skew"
    | "ignored-scratch-kanban"
    | "repaired-generated-progress"
    | "scheduler-unavailable"
    | "history-integrity"
    | "recovery";
  severity: LocalCiHistorySeverity;
  signature: string;
  operatorAction: string;
  actionable: boolean;
};

function category(value: LocalCiHistoryCategory): LocalCiHistoryCategory {
  return value;
}

function hasRootLayoutRuntimeSkewSignature(diagnostic: string): boolean {
  return (
    diagnostic.includes("canonical task table not found") ||
    diagnostic.includes("missing vn/checklist") ||
    /missing v\d+\/checklist/.test(diagnostic) ||
    diagnostic.includes("could not find vn directory") ||
    /could not find v\d+ directory/.test(diagnostic) ||
    diagnostic.includes("target must be a vn directory") ||
    /target must be a v\d+ directory/.test(diagnostic)
  );
}

export function classifyLocalHarnessCheck(
  record: WorkspaceCiMonitorRecord | null | undefined,
): LocalCiHistoryCategory | null {
  if (!record || record.source !== "local-harness") return null;
  if (record.state === "passed") {
    return category({
      id: "recovery",
      severity: "recovery",
      signature: "local-check-passed",
      operatorAction:
        "No repair needed; a same-session local Check recovery can be retained as evidence.",
      actionable: false,
    });
  }

  const diagnostic = [record.summary, record.error].filter(Boolean).join("\n");
  const lower = diagnostic.toLowerCase();

  if (record.state === "unavailable" && lower.includes("scheduler is not running")) {
    return category({
      id: "scheduler-unavailable",
      severity: "recoverable warning",
      signature: "scheduler-request-unavailable",
      operatorAction: "Wait for the monitor scheduler to start or request another local Check.",
      actionable: false,
    });
  }

  if (
    lower.includes("kanban.json") &&
    (lower.includes("/tmp/") ||
      lower.includes("tmp/smoke-workspace") ||
      lower.includes(`${WORKSPACE_SCRATCH_DIR}/`))
  ) {
    return category({
      id: "ignored-scratch-kanban",
      severity: "ignored scratch",
      signature: "scratch-kanban-schema-drift",
      operatorAction:
        "Ignore task-local scratch/smoke kanban state; canonical task-state validation is unchanged.",
      actionable: false,
    });
  }

  if (hasRootLayoutRuntimeSkewSignature(lower)) {
    return category({
      id: "actionable-failure",
      severity: "actionable failure",
      signature: "local-check-root-layout-runtime-skew",
      operatorAction:
        "Update or reinstall the bundled Pivan harness runtime, then rerun the local Check.",
      actionable: true,
    });
  }

  if (
    lower.includes("fix progress_mismatch") ||
    lower.includes("repairing generated progress") ||
    lower.includes("generated progress repair completed")
  ) {
    return category({
      id: "repaired-generated-progress",
      severity: "recoverable warning",
      signature: "generated-progress-repaired",
      operatorAction:
        "Re-run the local Check; generated progress was repaired before strict validation continued.",
      actionable: false,
    });
  }

  if (lower.includes("progress_mismatch") || lower.includes("status_mismatch")) {
    return category({
      id: "generated-progress-drift",
      severity: "actionable failure",
      signature: "generated-progress-drift",
      operatorAction: "Run generated-progress repair or inspect stale summary files.",
      actionable: true,
    });
  }

  if (lower.includes("active-task-lock-warning")) {
    return category({
      id: "active-task-lock-warning",
      severity: "recoverable warning",
      signature: "active-task-lock-warning",
      operatorAction:
        "Treat as normal in-flight Kanban task activity; terminal verification and finalization remain strict.",
      actionable: false,
    });
  }

  if (
    (lower.includes("unrecognized arguments") || lower.includes("unknown option")) &&
    lower.includes("local-check-noise-policy")
  ) {
    return category({
      id: "local-check-runtime-skew",
      severity: "recoverable warning",
      signature: "local-check-runtime-skew",
      operatorAction:
        "Update or reinstall the bundled Pivan harness runtime; the installed helper is too old for local Check noise policy.",
      actionable: false,
    });
  }

  if (
    lower.includes("local-check active") &&
    lower.includes("warning-only") &&
    lower.includes("terminal validation remains strict") &&
    (lower.includes("repositories[") || lower.includes("pullrequests["))
  ) {
    return category({
      id: "active-schema-drift-warning",
      severity: "recoverable warning",
      signature: lower.includes("structured ci metadata")
        ? "active-pr-ci-structured-metadata"
        : "active-kanban-warning-only-metadata",
      operatorAction:
        "Treat as bounded active/in-flight Kanban metadata; terminal validation and finalization remain strict.",
      actionable: false,
    });
  }

  if (
    lower.includes("schema drift") &&
    lower.includes("repositories[") &&
    (lower.includes("worktree") || lower.includes("worktreepath"))
  ) {
    return category({
      id: "active-schema-drift-warning",
      severity: "recoverable warning",
      signature: "active-repository-worktree-field-drift",
      operatorAction:
        "Treat as active/in-flight local Check noise only; terminal validation still fails strict drift.",
      actionable: false,
    });
  }

  if (lower.includes("lastupdated") && lower.includes("kanban.json")) {
    return category({
      id: "active-schema-drift-warning",
      severity: "recoverable warning",
      signature: "active-last-updated-drift",
      operatorAction:
        "Treat as active/in-flight local Check noise only; terminal validation still fails strict drift.",
      actionable: false,
    });
  }

  if (lower.includes("malformed") || lower.includes("concatenated json")) {
    return category({
      id: "history-integrity",
      severity: "history integrity",
      signature: "malformed-jsonl-record",
      operatorAction:
        "Preserve the retained history artifact for diagnostics; do not treat it as task-state corruption.",
      actionable: false,
    });
  }

  return category({
    id: "actionable-failure",
    severity: "actionable failure",
    signature: "local-check-failure",
    operatorAction:
      "Start a bounded local harness Check repair session if the failure is still present.",
    actionable: true,
  });
}
