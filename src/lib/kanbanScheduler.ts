import type { KanbanMetadata, TaskSummary } from "../types";

const KANBAN_SCHEDULER_RUN_STATES = [
  "idle",
  "queued",
  "preflight",
  "starting",
  "running",
  "pausing",
  "stopping",
  "handoff-writing",
  "succeeded",
  "blocked",
  "needs-operator",
  "failed",
  "timeout",
  "cancelled",
] as const;

export type KanbanSchedulerRunState = (typeof KANBAN_SCHEDULER_RUN_STATES)[number];

export type KanbanSchedulerEligibility = {
  eligible: boolean;
  reasons: string[];
};

type KanbanSchedulerUpdateRequest = {
  runState: KanbanSchedulerRunState;
  runId: string;
  attempt: number;
  controller: string;
  piSession?: string | null;
  deadline?: string | null;
  lastHeartbeat?: string | null;
  pauseRequested?: boolean;
  stopRequested?: boolean;
  stopReason?: string | null;
  lastOutcome?: string | null;
  nextAction: string;
  resumePrompt: string;
  evidence: string;
  traceSummary: string;
};

export type BuildKanbanSchedulerFilesInput = {
  task: TaskSummary;
  existingKanbanContent: string | null;
  existingTraceContent: string;
  request: KanbanSchedulerUpdateRequest;
  timestamp: string;
};

export type BuiltKanbanSchedulerFiles = {
  kanbanContent: string;
  traceContent: string;
};

const OPERATOR_ONLY_LANES = new Set(["Integrate", "Done"]);
const UNSAFE_STATUS_MARKERS = ["✅ Done", "❌ Cancelled", "🔴 Blocked"];
const ACTIVE_DISPATCHER_STATES = new Set<KanbanSchedulerRunState>([
  "queued",
  "preflight",
  "starting",
  "running",
  "pausing",
  "stopping",
  "handoff-writing",
]);
const OPERATOR_GATE_STATES = new Set<KanbanSchedulerRunState>(["blocked", "needs-operator"]);
const CIRCUIT_BREAKER_STATES = new Set<KanbanSchedulerRunState>(["failed", "timeout", "cancelled"]);
const CIRCUIT_BREAKER_ATTEMPT_LIMIT = 3;

function normalizeSingleLine(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function normalizeLabel(value: string): string {
  return value.trim().toLowerCase();
}

function sectionHeadingPattern(line: string): string | null {
  const match = /^##\s+(.+?)\s*$/.exec(line);
  return match ? normalizeLabel(match[1]) : null;
}

function findSectionRange(lines: string[], sectionTitle: string) {
  const target = normalizeLabel(sectionTitle);
  const start = lines.findIndex((line) => sectionHeadingPattern(line) === target);
  if (start < 0) return null;
  const nextRelative = lines
    .slice(start + 1)
    .findIndex((line) => sectionHeadingPattern(line) !== null);
  const end = nextRelative < 0 ? lines.length : start + 1 + nextRelative;
  return { start, end };
}

function ensureSection(lines: string[], sectionTitle: string) {
  const existing = findSectionRange(lines, sectionTitle);
  if (existing) return existing;
  if (lines.length > 0 && lines[lines.length - 1].trim() !== "") lines.push("");
  lines.push(`## ${sectionTitle}`, "");
  return { start: lines.length - 2, end: lines.length };
}

function setSectionField(lines: string[], sectionTitle: string, label: string, value: string) {
  const range = ensureSection(lines, sectionTitle);
  const targetPrefix = `**${label}:**`;
  const nextLine = `${targetPrefix} ${normalizeSingleLine(value)}`;
  for (let index = range.start + 1; index < range.end; index += 1) {
    if (lines[index].startsWith(targetPrefix)) {
      lines[index] = nextLine;
      return;
    }
  }

  let insertAt = range.end;
  while (insertAt > range.start + 1 && lines[insertAt - 1].trim() === "") insertAt -= 1;
  lines.splice(insertAt, 0, nextLine);
}

function baseKanbanTemplate(task: TaskSummary, timestamp: string) {
  return `# Kanban Metadata — ${task.id} ${task.slug}

## Mode

**Type:** Dispatcher-managed
**Autonomy level:** A1
**Last updated:** ${timestamp}

## Lane

**Current lane:** Plan
**Substate:** Ready
**Return count:** 0
**Target return lane:** none

## Handoff

**Next action:** Continue from the dispatcher run handoff.
**Resume prompt:** Open the task cockpit and read the latest trace checkpoint.
**Evidence:** Created by the single-card dispatcher workflow runtime.

## Scheduler

**Run state:** idle
**Run ID:** none
**Attempt:** 0
**Controller:** none
**Pi session:** none
**Started:** none
**Deadline:** none
**Last heartbeat:** none
**Pause requested:** no
**Stop requested:** no
**Stop reason:** none
**Last outcome:** none

## Transitions
`;
}

function ensureKanbanContent(task: TaskSummary, existingContent: string | null, timestamp: string) {
  const trimmed = existingContent?.trimEnd();
  return trimmed ? trimmed : baseKanbanTemplate(task, timestamp).trimEnd();
}

function appendTraceCheckpoint(existingTraceContent: string, timestamp: string, summary: string) {
  const trimmed = existingTraceContent.trimEnd();
  const checkpoint = `### ${timestamp} — Kanban dispatcher workflow\n\n- ${normalizeSingleLine(summary)}\n`;
  return `${trimmed}\n\n${checkpoint}`;
}

function autonomyRank(metadata: KanbanMetadata | null | undefined): number {
  const raw = metadata?.autonomyLevel ?? "";
  const match = /A(\d)/i.exec(raw);
  return match ? Number(match[1]) : 0;
}

export function deriveSingleCardDispatcherEligibility(
  task: TaskSummary,
): KanbanSchedulerEligibility {
  const reasons: string[] = [];
  const metadata = task.kanban ?? null;
  const status = task.statusText ?? "";
  const lane = metadata?.currentLane ?? "";
  const scheduler = metadata?.scheduler;
  const runState = normalizeSingleLine(scheduler?.runState) as KanbanSchedulerRunState;
  const attempt = scheduler?.attempt ?? 0;

  if (!task.latestVersion) reasons.push("Task has no active version folder.");
  if (UNSAFE_STATUS_MARKERS.some((marker) => status.includes(marker))) {
    reasons.push(`Task lifecycle status is not dispatchable: ${status || "unknown"}.`);
  }
  if (!metadata) reasons.push("Task has no kanban.md metadata.");
  if (metadata?.modeType !== "Dispatcher-managed") {
    reasons.push("Workflow mode must be Dispatcher-managed.");
  }
  if (OPERATOR_ONLY_LANES.has(lane)) reasons.push(`${lane} lane remains operator-only.`);
  if (autonomyRank(metadata) < 1) reasons.push("Autonomy level must be A1 or higher.");
  if (
    metadata?.guardrails.some((guardrail) => {
      const statusValue = guardrail.status ?? (guardrail.checked ? "passed" : null);
      return statusValue === "failed" || statusValue === "needs-operator";
    })
  ) {
    reasons.push("A failed or needs-operator guardrail blocks dispatch.");
  }
  if (ACTIVE_DISPATCHER_STATES.has(runState)) {
    reasons.push(`Workflow run ${scheduler?.runId ?? "unknown"} is already active.`);
  }
  if (OPERATOR_GATE_STATES.has(runState)) {
    reasons.push(`Workflow run ${scheduler?.runId ?? "unknown"} needs operator review.`);
  }
  if (attempt >= CIRCUIT_BREAKER_ATTEMPT_LIMIT && CIRCUIT_BREAKER_STATES.has(runState)) {
    reasons.push(
      `Circuit breaker: ${CIRCUIT_BREAKER_ATTEMPT_LIMIT} failed/no-progress dispatcher attempts require operator review.`,
    );
  }

  return { eligible: reasons.length === 0, reasons };
}

export function buildSingleCardDispatcherPrompt({
  task,
  metadata,
  runId,
  deadline,
}: {
  task: TaskSummary;
  metadata: KanbanMetadata | null | undefined;
  runId: string;
  deadline: string;
}) {
  const allowed = metadata?.allowedActions?.length
    ? metadata.allowedActions.join(", ")
    : "read task artifacts, update task handoff";
  const forbidden = metadata?.forbiddenActions?.length
    ? metadata.forbiddenActions.join(", ")
    : "push, merge, deploy, protected branch changes, broad automation";
  const stopConditions = metadata?.stopConditions?.length
    ? metadata.stopConditions.join("; ")
    : "scope ambiguity; failed guardrail; forbidden action needed";

  return `You are running a bounded RepoHub Kanban dispatcher-managed workflow run.\n\nTask: ${task.id} ${task.slug}\nTask path: ${task.path}\nMode: Dispatcher-managed\nRun ID: ${runId}\nActive phase/lane: ${metadata?.currentLane ?? "unknown"}\nPersona: ${metadata?.lanePersona ?? "dispatcher"}\nSession model: single resumable Pi RPC session\nAutonomy level: ${metadata?.autonomyLevel ?? "unknown"}\nAllowed actions: ${allowed}\nForbidden actions: ${forbidden}\nDeadline: ${deadline}\nStop conditions: ${stopConditions}\n\nCanonical state files are checklist.md, plan.md, trace.md, and kanban.md in the task latest version folder. Task files are the source of truth; there is no hidden board record.\n\nBefore doing work:\n1. Read checklist.md, plan.md, trace.md, and kanban.md.\n2. Confirm the current phase, allowed actions, and stop conditions.\n3. Stop and ask for operator help if state is unsafe, ambiguous, or any forbidden action is required.\n\nDuring work:\n1. Do only the next bounded phase/workflow step.\n2. Keep task files canonical and concise.\n3. Do not launch a queue, spawn additional workers, auto-merge, deploy, change protected branches, or bypass guardrails.\n\nBefore exit:\n1. Append trace.md with a concise outcome/evidence checkpoint.\n2. Update kanban.md Handoff with next action, resume prompt, evidence, and risks/open questions if any.\n3. If you stop at any HITL/permission/safety gate, update kanban.md Scheduler Run state to needs-operator, Lane Substate to Needs operator, and Last outcome to the blocker reason before exiting.\n4. If you complete the bounded run successfully, update kanban.md Scheduler Run state to succeeded and Last outcome to the completed handoff summary.\n5. Update checklist.md only for completed task items.\n6. Do not mark lifecycle status Done unless the operator explicitly requested task close.\n7. Stop at any HITL gate.`;
}

export function buildKanbanSchedulerFiles({
  task,
  existingKanbanContent,
  existingTraceContent,
  request,
  timestamp,
}: BuildKanbanSchedulerFilesInput): BuiltKanbanSchedulerFiles {
  if (!KANBAN_SCHEDULER_RUN_STATES.includes(request.runState)) {
    throw new Error("Choose a valid scheduler run state.");
  }
  if (!normalizeSingleLine(request.runId)) throw new Error("Run ID is required.");
  if (!normalizeSingleLine(request.controller)) throw new Error("Controller is required.");
  if (!normalizeSingleLine(request.nextAction)) throw new Error("Next action is required.");
  if (!normalizeSingleLine(request.resumePrompt)) throw new Error("Resume prompt is required.");
  if (!normalizeSingleLine(request.traceSummary)) throw new Error("Trace summary is required.");

  const lines = ensureKanbanContent(task, existingKanbanContent, timestamp).split("\n");
  setSectionField(lines, "Mode", "Type", "Dispatcher-managed");
  setSectionField(lines, "Mode", "Owner/session", request.controller);
  setSectionField(lines, "Mode", "Last updated", timestamp);
  setSectionField(lines, "Scheduler", "Run state", request.runState);
  setSectionField(lines, "Scheduler", "Run ID", request.runId);
  setSectionField(lines, "Scheduler", "Attempt", String(request.attempt));
  setSectionField(lines, "Scheduler", "Controller", request.controller);
  setSectionField(lines, "Scheduler", "Pi session", request.piSession ?? "none");
  setSectionField(lines, "Scheduler", "Started", timestamp);
  setSectionField(lines, "Scheduler", "Deadline", request.deadline ?? "none");
  setSectionField(lines, "Scheduler", "Last heartbeat", request.lastHeartbeat ?? timestamp);
  setSectionField(lines, "Scheduler", "Pause requested", request.pauseRequested ? "yes" : "no");
  setSectionField(lines, "Scheduler", "Stop requested", request.stopRequested ? "yes" : "no");
  setSectionField(lines, "Scheduler", "Stop reason", request.stopReason ?? "none");
  setSectionField(lines, "Scheduler", "Last outcome", request.lastOutcome ?? "none");
  setSectionField(lines, "Lane", "Substate", substateForRunState(request.runState));
  setSectionField(lines, "Handoff", "Next action", request.nextAction);
  setSectionField(lines, "Handoff", "Resume prompt", request.resumePrompt);
  setSectionField(
    lines,
    "Handoff",
    "Evidence",
    request.evidence || `Scheduler run ${request.runId}`,
  );

  if (["needs-operator", "failed", "timeout"].includes(request.runState)) {
    const evidence = request.evidence || `Scheduler run ${request.runId}`;
    const outcome = request.lastOutcome ?? request.runState;
    setSectionField(lines, "Pushback", "Failed check", "Dispatcher workflow outcome");
    setSectionField(lines, "Pushback", "Observed", outcome);
    setSectionField(
      lines,
      "Pushback",
      "Expected",
      "Dispatcher completes within allowed actions or stops at an operator gate.",
    );
    setSectionField(
      lines,
      "Pushback",
      "Repro",
      "Review the linked Pi RPC session and trace checkpoint.",
    );
    setSectionField(lines, "Pushback", "Evidence", evidence);
    setSectionField(
      lines,
      "Pushback",
      "Return criteria",
      "Operator resolves the blocker and explicitly starts another dispatcher run or transitions the card.",
    );
  }

  return {
    kanbanContent: lines.join("\n").trimEnd() + "\n",
    traceContent: appendTraceCheckpoint(existingTraceContent, timestamp, request.traceSummary),
  };
}

function substateForRunState(runState: KanbanSchedulerRunState) {
  if (["queued", "preflight", "starting", "running", "handoff-writing"].includes(runState)) {
    return "Running";
  }
  if (["blocked"].includes(runState)) return "Blocked";
  if (["needs-operator", "failed", "timeout", "cancelled"].includes(runState)) {
    return "Needs operator";
  }
  if (runState === "succeeded") return "Ready";
  return "Ready";
}

export function formatSchedulerRunState(value: string | null | undefined) {
  const normalized = normalizeSingleLine(value);
  return normalized ? normalized : "idle";
}

export function createSchedulerRunId(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `workflow-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}
