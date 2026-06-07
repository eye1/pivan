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

const DEFAULT_ONE_CLICK_ALLOWED_ACTIONS =
  "read task files; lock/activate the task; inspect and edit task/source files within task scope; create task-scoped source worktree/branch when needed; run validation; run required smoke; push/open PR when task scope requires it; update checklist.md, trace.md, and kanban.md as work completes";
const DEFAULT_ONE_CLICK_FORBIDDEN_ACTIONS =
  "deploy; protected branch changes; bypass failed guardrails; mark lifecycle Done without completion evidence; write non-canonical checklist statuses; create unrelated task records";
const DEFAULT_ONE_CLICK_STOP_CONDITIONS =
  "unclear task scope; unsafe branch state; validation failure needing judgment; missing credentials/network; deploy/protected branch action required; operator approval explicitly required by task files";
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
**Autonomy level:** A3
**Owner/session:** one-click task run
**Last updated:** ${timestamp}
**Allowed actions:** ${DEFAULT_ONE_CLICK_ALLOWED_ACTIONS}
**Forbidden actions:** ${DEFAULT_ONE_CLICK_FORBIDDEN_ACTIONS}
**Stop conditions:** ${DEFAULT_ONE_CLICK_STOP_CONDITIONS}
**Persona:** Implementer

## Lane

**Current lane:** Coding
**Substate:** Ready
**Return count:** 0
**Target return lane:** none

## Handoff

**Next action:** Start one Pi session to complete the task from canonical task files.
**Resume prompt:** Read checklist.md, plan.md, trace.md, and kanban.md, then complete the task end-to-end.
**Evidence:** Created by one-click Kanban task start.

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
  if (metadata && metadata.modeType !== "Dispatcher-managed") {
    reasons.push("Workflow mode must be Dispatcher-managed.");
  }
  if (OPERATOR_ONLY_LANES.has(lane)) reasons.push(`${lane} lane remains operator-only.`);
  if (metadata && autonomyRank(metadata) < 1) reasons.push("Autonomy level must be A1 or higher.");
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
    : DEFAULT_ONE_CLICK_ALLOWED_ACTIONS;
  const forbidden = metadata?.forbiddenActions?.length
    ? metadata.forbiddenActions.join(", ")
    : DEFAULT_ONE_CLICK_FORBIDDEN_ACTIONS;
  const stopConditions = metadata?.stopConditions?.length
    ? metadata.stopConditions.join("; ")
    : DEFAULT_ONE_CLICK_STOP_CONDITIONS;

  return `You are the single RepoHub Kanban task-run session. Do not plan a workflow. Do not create handoff theater. Try to complete the task.\n\nTask: ${task.id} ${task.slug}\nTask path: ${task.path}\nRun ID: ${runId}\nLane: ${metadata?.currentLane ?? "Coding"}\nSession model: one Pi RPC session for this task\nDeadline: ${deadline}\n\nAllowed actions: ${allowed}\nForbidden actions: ${forbidden}\nStop conditions: ${stopConditions}\n\nCanonical files are checklist.md, plan.md, trace.md, and kanban.md in the latest version folder. They are the task truth. Kanban is only operational state.\n\nDo this, in order:\n1. Read checklist.md, plan.md, trace.md, and kanban.md.\n2. Execute the next unfinished checklist/plan work directly. If source work is needed, follow the task/epic branch and PR rules.\n3. After each meaningful change or discovery, update trace.md and checklist.md using only canonical checklist statuses: 🟡 Not started, 🟡 In progress, ✅ Done, 🔴 Blocked, ❌ Cancelled. Never invent statuses such as “phase complete” in the status line.\n4. Keep kanban.md current with the run state, linked session, next action, evidence, and blocker if any.\n5. Validate and smoke when the task requires it.\n6. Push/open/merge only when allowed by the task files and checks are green; never deploy or change protected branches unless explicitly approved.\n\nExit rules:\n- If the task is complete but final close needs operator confirmation, set kanban Scheduler Run state to succeeded and Lane Substate to Done evidence pending.\n- If blocked or unsafe, set Scheduler Run state to needs-operator and Lane Substate to Needs operator, with the exact blocker in Last outcome.\n- If validation fails, set Scheduler Run state to failed and Lane Substate to CI failed or Validation failed.\n- Do not start another worker/session. This is the one session.`;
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
  setSectionField(lines, "Mode", "Autonomy level", "A3");
  setSectionField(lines, "Mode", "Owner/session", request.controller);
  setSectionField(lines, "Mode", "Allowed actions", DEFAULT_ONE_CLICK_ALLOWED_ACTIONS);
  setSectionField(lines, "Mode", "Forbidden actions", DEFAULT_ONE_CLICK_FORBIDDEN_ACTIONS);
  setSectionField(lines, "Mode", "Stop conditions", DEFAULT_ONE_CLICK_STOP_CONDITIONS);
  setSectionField(lines, "Mode", "Persona", "Implementer");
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
  setSectionField(lines, "Lane", "Current lane", laneForRunState(request.runState));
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

function laneForRunState(runState: KanbanSchedulerRunState) {
  if (["queued", "preflight", "starting", "running", "handoff-writing"].includes(runState)) {
    return "Coding";
  }
  if (runState === "succeeded") return "Review";
  if (["blocked", "needs-operator", "failed", "timeout", "cancelled"].includes(runState)) {
    return "Review";
  }
  return "Coding";
}

function substateForRunState(runState: KanbanSchedulerRunState) {
  if (["queued", "preflight", "starting", "running", "handoff-writing"].includes(runState)) {
    return "Running";
  }
  if (["blocked"].includes(runState)) return "Blocked";
  if (runState === "failed") return "Validation failed";
  if (["needs-operator", "timeout", "cancelled"].includes(runState)) {
    return "Needs operator";
  }
  if (runState === "succeeded") return "Done evidence pending";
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
