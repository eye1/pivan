import {
  isTaskCreationFinalized,
  isProposedTask,
  taskCreationNotFinalizedReason,
  taskProposalNotApprovedReason,
} from "../../../shared/taskCreation";

/** Explanatory policy only. Native admission/launch remains authoritative. */
export type KanbanEligibilityInput = {
  taskCreationState?: string | null;
  statusText?: string | null;
  kanban?: {
    modeType?: string | null;
    autonomyLevel?: string | null;
    currentLane?: string | null;
    guardrails: ReadonlyArray<{ status?: string | null; checked?: boolean }>;
    scheduler?: {
      runState?: string | null;
      runId?: string | null;
      attempt?: number | null;
      stopRequested?: boolean | null;
      pauseRequested?: boolean | null;
    } | null;
  } | null;
};

export type KanbanSchedulerEligibility = { eligible: boolean; reasons: string[] };

const OPERATOR_ONLY_LANES = new Set(["Integrate", "Done"]);
const UNSAFE_STATUS_MARKERS = ["✅ Done", "❌ Cancelled", "🔴 Blocked"];
const ACTIVE_DISPATCHER_STATES = new Set([
  "queued",
  "preflight",
  "starting",
  "running",
  "pausing",
  "stopping",
  "handoff-writing",
]);
const OPERATOR_GATE_STATES = new Set(["blocked", "needs-operator"]);
const CIRCUIT_BREAKER_STATES = new Set(["failed", "timeout", "cancelled"]);
const CIRCUIT_BREAKER_ATTEMPT_LIMIT = 3;

export function isActiveDispatcherRun(runState: string) {
  return ACTIVE_DISPATCHER_STATES.has(runState);
}

function isOperatorGateRun(runState: string) {
  return OPERATOR_GATE_STATES.has(runState);
}

export function evaluateDispatcherEligibility(
  task: KanbanEligibilityInput,
  automatic = false,
): KanbanSchedulerEligibility {
  const reasons: string[] = [];
  const metadata = task.kanban ?? null;
  const status = task.statusText ?? "";
  const lane = metadata?.currentLane ?? "";
  const scheduler = metadata?.scheduler;
  const runState = (scheduler?.runState ?? "").replace(/\s+/g, " ").trim();
  const attempt = scheduler?.attempt ?? 0;
  const autonomyMatch = /A(\d)/i.exec(metadata?.autonomyLevel ?? "");
  const autonomy = autonomyMatch ? Number(autonomyMatch[1]) : 0;

  if (!isTaskCreationFinalized(task)) reasons.push(taskCreationNotFinalizedReason());
  if (isProposedTask(task)) reasons.push(taskProposalNotApprovedReason());
  const excludedStatuses = automatic ? UNSAFE_STATUS_MARKERS : ["✅ Done", "❌ Cancelled"];
  if (excludedStatuses.some((marker) => status.includes(marker))) {
    reasons.push(`Task lifecycle status is not dispatchable: ${status || "unknown"}.`);
  }
  if (metadata && metadata.modeType !== "Dispatcher-managed") {
    reasons.push("Workflow mode must be Dispatcher-managed.");
  }
  if (lane === "Done" || (automatic && OPERATOR_ONLY_LANES.has(lane)))
    reasons.push(`${lane} lane remains operator-only.`);
  if (metadata && autonomy < 1) reasons.push("Autonomy level must be A1 or higher.");
  if (
    automatic &&
    metadata?.guardrails.some((guardrail) => {
      const statusValue = guardrail.status ?? (guardrail.checked ? "passed" : null);
      return statusValue === "failed" || statusValue === "needs-operator";
    })
  ) {
    reasons.push("A failed or needs-operator guardrail blocks dispatch.");
  }
  if (isActiveDispatcherRun(runState)) {
    reasons.push(`Workflow run ${scheduler?.runId ?? "unknown"} is already active.`);
  }
  if (scheduler?.stopRequested || scheduler?.pauseRequested) {
    reasons.push(
      "Start paused by saved Stop/Pause controls; inspection remains available. Explicitly clear the control before execution.",
    );
  }
  if (automatic && isOperatorGateRun(runState)) {
    reasons.push(`Workflow run ${scheduler?.runId ?? "unknown"} needs operator review.`);
  }
  if (
    automatic &&
    attempt >= CIRCUIT_BREAKER_ATTEMPT_LIMIT &&
    CIRCUIT_BREAKER_STATES.has(runState)
  ) {
    reasons.push(
      `Circuit breaker: ${CIRCUIT_BREAKER_ATTEMPT_LIMIT} failed/no-progress dispatcher attempts require operator review.`,
    );
  }
  return { eligible: reasons.length === 0, reasons };
}
