import type { KanbanMetadata, TaskSummary } from "../types";

const TERMINAL_STATUS_MARKERS = ["✅ Done", "❌ Cancelled", "🔴 Blocked"];

export type KanbanWorkflowMode = "Monitor" | "Dispatcher-managed";

export type KanbanStartWorkflowRequest = {
  mode: KanbanWorkflowMode;
  firstStep: string;
  allowedActions: string;
  forbiddenActions: string;
  stopConditions: string;
};

export type KanbanStartWorkflowEligibility = {
  eligible: boolean;
  reasons: string[];
};

export type BuildKanbanStartWorkflowFilesInput = {
  task: TaskSummary;
  metadata: KanbanMetadata | null;
  existingKanbanContent: string | null;
  existingTraceContent: string;
  request: KanbanStartWorkflowRequest;
  timestamp: string;
};

export type BuiltKanbanStartWorkflowFiles = {
  kanbanContent: string;
  traceContent: string;
};

function normalizeSingleLine(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function normalizeList(value: string): string {
  return value
    .split(/[;,]/)
    .map((item) => normalizeSingleLine(item))
    .filter(Boolean)
    .join("; ");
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
  if (lines.length > 0 && lines[lines.length - 1]?.trim() !== "") lines.push("");
  lines.push(`## ${sectionTitle}`, "");
  return { start: lines.length - 2, end: lines.length };
}

function setSectionField(lines: string[], sectionTitle: string, label: string, value: string) {
  const range = ensureSection(lines, sectionTitle);
  const targetPrefix = `**${label}:**`;
  const nextLine = `${targetPrefix} ${normalizeSingleLine(value)}`;
  for (let index = range.start + 1; index < range.end; index += 1) {
    if (lines[index]?.startsWith(targetPrefix)) {
      lines[index] = nextLine;
      return;
    }
  }

  let insertAt = range.end;
  while (insertAt > range.start + 1 && lines[insertAt - 1]?.trim() === "") insertAt -= 1;
  lines.splice(insertAt, 0, nextLine);
}

function baseKanbanTemplate(task: TaskSummary, timestamp: string) {
  return `# Kanban Metadata — ${task.id} ${task.slug}

## Mode

**Type:** Monitor
**Autonomy level:** A0
**Owner/session:** none
**Last updated:** ${timestamp}

## Lane

**Current lane:** Intake
**Substate:** Ready
**Return count:** 0
**Target return lane:** none

## Handoff

**Next action:** Review workflow setup.
**Resume prompt:** Open the task detail rail and review workflow state.
**Evidence:** Created by Start workflow.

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

function appendTraceCheckpoint(
  existingTraceContent: string,
  timestamp: string,
  task: TaskSummary,
  request: KanbanStartWorkflowRequest,
) {
  const modeSummary =
    request.mode === "Dispatcher-managed"
      ? "Dispatcher-managed workflow initialized; runtime dispatch remains a bounded follow-up action."
      : "Monitor workflow initialized; Kanban will observe task state without taking execution ownership.";
  const checkpoint = `### ${timestamp} — Kanban start workflow

- ${modeSummary}
- First step: ${normalizeSingleLine(request.firstStep)}
- Allowed actions: ${normalizeList(request.allowedActions) || "none recorded"}
- Forbidden actions: ${normalizeList(request.forbiddenActions) || "none recorded"}
- Stop conditions: ${normalizeList(request.stopConditions) || "none recorded"}
- Next: continue ${task.id} from the canonical task files; no hidden Kanban board record was created.
`;
  return `${existingTraceContent.trimEnd()}\n\n${checkpoint}`;
}

function defaultLaneForMode(mode: KanbanWorkflowMode, metadata: KanbanMetadata | null) {
  if (metadata?.currentLane) return metadata.currentLane;
  return mode === "Dispatcher-managed" ? "Plan" : "Intake";
}

export function deriveStartWorkflowEligibility(task: TaskSummary): KanbanStartWorkflowEligibility {
  const reasons: string[] = [];
  const status = task.statusText ?? "";
  const schedulerState = task.kanban?.scheduler?.runState;

  if (!task.latestVersion) reasons.push("Task has no active version folder.");
  if (task.kanban) reasons.push("Workflow metadata is already initialized.");
  if (TERMINAL_STATUS_MARKERS.some((marker) => status.includes(marker))) {
    reasons.push(`Task lifecycle status is not workflow-startable: ${status || "unknown"}.`);
  }
  if (task.lock) reasons.push(`Task is already locked by ${task.lock.owner}.`);
  if (schedulerState === "starting" || schedulerState === "running") {
    reasons.push(`Workflow run ${task.kanban?.scheduler?.runId ?? "unknown"} is already active.`);
  }

  return { eligible: reasons.length === 0, reasons };
}

export function defaultStartWorkflowRequest(
  task: TaskSummary,
  mode: KanbanWorkflowMode = "Dispatcher-managed",
): KanbanStartWorkflowRequest {
  return {
    mode,
    firstStep:
      mode === "Dispatcher-managed"
        ? `Start ${task.id} by reading checklist.md, plan.md, trace.md, and kanban.md, then execute the next bounded planning step.`
        : `Monitor ${task.id} from the existing task files and live session state.`,
    allowedActions:
      mode === "Dispatcher-managed"
        ? "read task files; update kanban.md handoff; append trace checkpoint; update checklist only for completed task items"
        : "read task files; open cockpit; review handoff and evidence",
    forbiddenActions:
      "create new task records; hidden board state; merge; deploy; protected branch changes; bypass failed guardrails",
    stopConditions:
      "unclear scope; unsafe branch state; failed validation needing judgment; operator approval required",
  };
}

export function buildKanbanStartWorkflowFiles({
  task,
  metadata,
  existingKanbanContent,
  existingTraceContent,
  request,
  timestamp,
}: BuildKanbanStartWorkflowFilesInput): BuiltKanbanStartWorkflowFiles {
  const firstStep = normalizeSingleLine(request.firstStep);
  if (!firstStep) throw new Error("First step is required.");

  const lines = ensureKanbanContent(task, existingKanbanContent, timestamp).split("\n");
  const autonomyLevel = request.mode === "Dispatcher-managed" ? "A1" : "A0";
  const lane = defaultLaneForMode(request.mode, metadata);
  const substate = request.mode === "Dispatcher-managed" ? "Ready" : "Monitoring";
  const evidence = `Start workflow initialized at ${timestamp}; canonical task files remain the source of truth.`;

  setSectionField(lines, "Mode", "Type", request.mode);
  setSectionField(lines, "Mode", "Autonomy level", autonomyLevel);
  setSectionField(lines, "Mode", "Owner/session", "operator-started workflow");
  setSectionField(lines, "Mode", "Last updated", timestamp);
  setSectionField(lines, "Mode", "Allowed actions", normalizeList(request.allowedActions));
  setSectionField(lines, "Mode", "Forbidden actions", normalizeList(request.forbiddenActions));
  setSectionField(lines, "Mode", "Stop conditions", normalizeList(request.stopConditions));
  setSectionField(
    lines,
    "Mode",
    "Persona",
    request.mode === "Dispatcher-managed" ? "Planner" : "Monitor",
  );
  setSectionField(lines, "Lane", "Current lane", lane);
  setSectionField(lines, "Lane", "Substate", substate);
  setSectionField(lines, "Lane", "Return count", String(metadata?.returnCount ?? 0));
  setSectionField(lines, "Lane", "Target return lane", metadata?.targetReturnLane ?? "none");
  setSectionField(lines, "Handoff", "Next action", firstStep);
  setSectionField(lines, "Handoff", "Resume prompt", firstStep);
  setSectionField(lines, "Handoff", "Evidence", evidence);
  setSectionField(lines, "Scheduler", "Run state", "idle");
  setSectionField(lines, "Scheduler", "Controller", "workflow-not-dispatched");
  setSectionField(lines, "Scheduler", "Last outcome", "Start workflow initialized");

  return {
    kanbanContent: `${lines.join("\n").trimEnd()}\n`,
    traceContent: appendTraceCheckpoint(existingTraceContent, timestamp, task, request),
  };
}
