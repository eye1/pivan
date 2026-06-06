import type { KanbanMetadata, TaskSummary } from "../types";

const TERMINAL_STATUS_MARKERS = ["✅ Done", "❌ Cancelled", "🔴 Blocked"];

export type KanbanWorkflowMode = "Monitor" | "Dispatcher-managed";

export type KanbanWorkflowRecipeId =
  | "planning"
  | "measurement"
  | "implementation"
  | "qa-smoke"
  | "pr-close"
  | "monitor";

export type KanbanWorkflowRecipe = {
  id: KanbanWorkflowRecipeId;
  label: string;
  mode: KanbanWorkflowMode;
  autonomyLevel: string;
  lane: string;
  persona: string;
  description: string;
  firstStep: (task: TaskSummary) => string;
  allowedActions: string;
  forbiddenActions: string;
  stopConditions: string;
};

export type KanbanStartWorkflowRequest = {
  mode: KanbanWorkflowMode;
  recipeId: KanbanWorkflowRecipeId;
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

export const KANBAN_WORKFLOW_RECIPES: KanbanWorkflowRecipe[] = [
  {
    id: "planning",
    label: "Planning / task-file setup",
    mode: "Dispatcher-managed",
    autonomyLevel: "A1",
    lane: "Plan",
    persona: "Planner",
    description:
      "Read canonical task files, verify scope, and prepare handoff without external/source inspection.",
    firstStep: (task) =>
      `Start ${task.id} by reading checklist.md, plan.md, trace.md, and kanban.md, then execute the next bounded planning step.`,
    allowedActions:
      "read task files; update kanban.md handoff; append trace checkpoint; update checklist only for completed task items",
    forbiddenActions:
      "create new task records; inspect source repos; inspect GitHub Actions; merge; deploy; protected branch changes; bypass failed guardrails",
    stopConditions:
      "external/source inspection needed; unclear scope; unsafe branch state; failed validation needing judgment; operator approval required",
  },
  {
    id: "measurement",
    label: "Measurement / research",
    mode: "Dispatcher-managed",
    autonomyLevel: "A2",
    lane: "Analysis",
    persona: "Analyst",
    description:
      "Measure CI/runtime evidence using read-only repo, GitHub Actions, and workflow configuration inspection.",
    firstStep: (task) =>
      `Start ${task.id} by measuring recent GitHub Actions runs, inspecting relevant workflow/config files read-only, and recording evidence before choosing a stabilization approach.`,
    allowedActions:
      "read task files; inspect GitHub Actions runs; inspect repo workflow/config files; run local read-only git/build metadata commands; update kanban.md handoff; append trace checkpoint; update checklist only for completed task items",
    forbiddenActions:
      "write source files; create commits; push; merge; deploy; protected branch changes; bypass failed guardrails",
    stopConditions:
      "network unavailable; source change required; unsafe branch state; failed validation needing judgment; operator approval required",
  },
  {
    id: "implementation",
    label: "Implementation",
    mode: "Dispatcher-managed",
    autonomyLevel: "A2",
    lane: "Coding",
    persona: "Coder",
    description:
      "Implement bounded source/task changes in the approved task scope, stopping before PR/merge gates.",
    firstStep: (task) =>
      `Start ${task.id} implementation by reading the task files, confirming branch/worktree safety, then making the next bounded source or task-state change.`,
    allowedActions:
      "read task files; inspect source files; edit approved task/source files; run local validation; update kanban.md handoff; append trace checkpoint; update checklist for completed items",
    forbiddenActions:
      "create unrelated task records; push without approval; merge; deploy; protected branch changes; bypass failed guardrails",
    stopConditions:
      "scope ambiguity; unsafe branch state; PR/merge/deploy action needed; failed validation needing judgment; operator approval required",
  },
  {
    id: "qa-smoke",
    label: "QA / smoke",
    mode: "Dispatcher-managed",
    autonomyLevel: "A2",
    lane: "QA",
    persona: "QA reviewer",
    description:
      "Run guardrails and smoke checks, capture evidence, and report pass/fail/skip reasons.",
    firstStep: (task) =>
      `Start ${task.id} QA by running the required focused/full validation and dev-app smoke checks, then recording evidence in task files.`,
    allowedActions:
      "read task files; run local validation; run dev-app smoke; inspect logs/screenshots; update kanban.md handoff; append trace checkpoint; update checklist for completed validation items",
    forbiddenActions:
      "change source to bypass checks; push without approval; merge; deploy; protected branch changes; hide failed guardrails",
    stopConditions:
      "validation failure needing judgment; smoke regression; environment unavailable; operator approval required",
  },
  {
    id: "pr-close",
    label: "PR / merge-close",
    mode: "Dispatcher-managed",
    autonomyLevel: "A3",
    lane: "Review/PR",
    persona: "Integrator",
    description:
      "Prepare PR evidence and close only through explicit operator-approved push/merge gates.",
    firstStep: (task) =>
      `Start ${task.id} PR/close work by verifying validation evidence, preparing PR status, and stopping for explicit operator approval before push, merge, or close.`,
    allowedActions:
      "read task files; inspect git/PR/CI status; prepare PR body/evidence; update kanban.md handoff; append trace checkpoint; update checklist for verified items",
    forbiddenActions:
      "push without explicit approval; merge without explicit approval; deploy; protected branch changes; bypass failed guardrails",
    stopConditions:
      "push needed; merge needed; CI failure; review feedback; deploy/protected branch action needed; operator approval required",
  },
  {
    id: "monitor",
    label: "Monitor only",
    mode: "Monitor",
    autonomyLevel: "A0",
    lane: "Intake",
    persona: "Monitor",
    description: "Observe task state and evidence without taking execution ownership.",
    firstStep: (task) => `Monitor ${task.id} from the existing task files and live session state.`,
    allowedActions: "read task files; open cockpit; review handoff and evidence",
    forbiddenActions:
      "write task files; create new task records; source changes; merge; deploy; protected branch changes; bypass failed guardrails",
    stopConditions: "operator requests action; ambiguity; evidence needs review",
  },
];

export function workflowRecipeById(id: KanbanWorkflowRecipeId): KanbanWorkflowRecipe {
  return KANBAN_WORKFLOW_RECIPES.find((recipe) => recipe.id === id) ?? KANBAN_WORKFLOW_RECIPES[0];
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
  const recipe = workflowRecipeById(request.recipeId);
  const modeSummary =
    request.mode === "Dispatcher-managed"
      ? `Dispatcher-managed workflow initialized with recipe ${recipe.label}; runtime dispatch remains a bounded follow-up action.`
      : `Monitor workflow initialized with recipe ${recipe.label}; Kanban will observe task state without taking execution ownership.`;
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
  recipeId?: KanbanWorkflowRecipeId,
): KanbanStartWorkflowRequest {
  const fallbackRecipeId: KanbanWorkflowRecipeId = mode === "Monitor" ? "monitor" : "planning";
  const recipe = workflowRecipeById(recipeId ?? fallbackRecipeId);
  return {
    mode: recipe.mode,
    recipeId: recipe.id,
    firstStep: recipe.firstStep(task),
    allowedActions: recipe.allowedActions,
    forbiddenActions: recipe.forbiddenActions,
    stopConditions: recipe.stopConditions,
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
  const recipe = workflowRecipeById(request.recipeId);
  const autonomyLevel = recipe.autonomyLevel;
  const lane = metadata?.currentLane ?? recipe.lane ?? defaultLaneForMode(request.mode, metadata);
  const substate = request.mode === "Dispatcher-managed" ? "Ready" : "Monitoring";
  const evidence = `Start workflow initialized at ${timestamp} with recipe ${recipe.label}; canonical task files remain the source of truth.`;

  setSectionField(lines, "Mode", "Type", request.mode);
  setSectionField(lines, "Mode", "Autonomy level", autonomyLevel);
  setSectionField(lines, "Mode", "Owner/session", "operator-started workflow");
  setSectionField(lines, "Mode", "Last updated", timestamp);
  setSectionField(lines, "Mode", "Allowed actions", normalizeList(request.allowedActions));
  setSectionField(lines, "Mode", "Forbidden actions", normalizeList(request.forbiddenActions));
  setSectionField(lines, "Mode", "Stop conditions", normalizeList(request.stopConditions));
  setSectionField(lines, "Mode", "Persona", recipe.persona);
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
