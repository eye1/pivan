import type { KanbanGuardrailStatus, KanbanMetadata, TaskSummary } from "../types";

export const KANBAN_GUARDRAIL_STATUSES: KanbanGuardrailStatus[] = [
  "not-required",
  "not-started",
  "running",
  "passed",
  "failed",
  "skipped",
  "needs-operator",
];

export type KanbanGuardrailUpdateRequest = {
  label: string;
  status: KanbanGuardrailStatus;
  group?: string;
  evidence?: string;
  reason?: string;
  command?: string;
};

export type BuildKanbanGuardrailUpdateFilesInput = {
  task: TaskSummary;
  metadata: KanbanMetadata | null;
  existingKanbanContent: string | null;
  existingTraceContent: string;
  request: KanbanGuardrailUpdateRequest;
  timestamp: string;
};

export type BuiltKanbanGuardrailUpdateFiles = {
  kanbanContent: string;
  traceContent: string;
  guardrailLine: string;
};

function normalizeSingleLine(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function normalizeSection(value: string): string {
  return value.trim().toLowerCase();
}

function sectionHeadingPattern(line: string): string | null {
  const match = /^##\s+(.+?)\s*$/.exec(line);
  return match ? normalizeSection(match[1]) : null;
}

function findSectionRange(lines: string[], sectionTitle: string) {
  const target = normalizeSection(sectionTitle);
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
  if (lines.length > 0 && lines[lines.length - 1].trim() !== "") {
    lines.push("");
  }
  lines.push(`## ${sectionTitle}`, "");
  return { start: lines.length - 2, end: lines.length };
}

function setSectionField(lines: string[], sectionTitle: string, label: string, value: string) {
  const normalizedValue = normalizeSingleLine(value);
  const range = ensureSection(lines, sectionTitle);
  const targetPrefix = `**${label}:**`;
  const nextLine = `${targetPrefix} ${normalizedValue}`;
  for (let index = range.start + 1; index < range.end; index += 1) {
    if (lines[index].startsWith(targetPrefix)) {
      lines[index] = nextLine;
      return;
    }
  }

  let insertAt = range.end;
  while (insertAt > range.start + 1 && lines[insertAt - 1].trim() === "") {
    insertAt -= 1;
  }
  lines.splice(insertAt, 0, nextLine);
}

function baseKanbanTemplate(task: TaskSummary, timestamp: string) {
  return `# Kanban Metadata — ${task.id} ${task.slug}

## Mode

**Type:** CLI operator guided
**Autonomy level:** A0
**Owner/session:** GUI guardrail capture
**Last updated:** ${timestamp}

## Lane

**Current lane:** ${normalizeSingleLine(task.kanban?.currentLane) || "QA"}
**Substate:** ${normalizeSingleLine(task.kanban?.substate) || "Running"}
**Return count:** ${task.kanban?.returnCount ?? 0}
**Target return lane:** ${normalizeSingleLine(task.kanban?.targetReturnLane) || "none"}

## Repo/branch/PR

**Repo(s):** repohub-gui
**Base branch:** origin/main
**Feature branch:** none
**PR:** none
**Deploy target:** none

## Guardrails

## Handoff

**Next action:** Continue from the recorded guardrail result.
**Resume prompt:** Open the task cockpit and read the latest trace checkpoint.
**Evidence:** Created from the Kanban board guardrail capture workflow.

## Transitions
`;
}

function ensureKanbanContent(task: TaskSummary, existingContent: string | null, timestamp: string) {
  const trimmed = existingContent?.trimEnd();
  if (trimmed) return trimmed;
  return baseKanbanTemplate(task, timestamp).trimEnd();
}

function normalizeGuardrailLabel(value: string) {
  return normalizeSingleLine(value).toLowerCase();
}

function parsedGuardrailLabel(line: string) {
  const rest = line.trim().match(/^- \[[ xX]?\]\s*(.+)$/)?.[1];
  if (!rest) return null;
  return normalizeSingleLine(rest.split(" — ")[0].split(" -- ")[0]);
}

function statusDisplay(status: KanbanGuardrailStatus) {
  switch (status) {
    case "not-required":
      return "not required";
    case "not-started":
      return "not started";
    case "needs-operator":
      return "needs operator";
    default:
      return status;
  }
}

function checkboxMarker(status: KanbanGuardrailStatus) {
  return status === "passed" ? "x" : " ";
}

function serializeGuardrailLine(request: KanbanGuardrailUpdateRequest) {
  const metadata: string[] = [`status: ${statusDisplay(request.status)}`];
  const group = normalizeSingleLine(request.group);
  const evidence = normalizeSingleLine(request.evidence);
  const reason = normalizeSingleLine(request.reason);
  const command = normalizeSingleLine(request.command);
  if (group) metadata.push(`group: ${group}`);
  if (evidence) metadata.push(`evidence: ${evidence}`);
  if (reason) metadata.push(`reason: ${reason}`);
  if (command) metadata.push(`command: ${command}`);
  return `- [${checkboxMarker(request.status)}] ${normalizeSingleLine(request.label)} — ${metadata.join(
    "; ",
  )}`;
}

function upsertGuardrail(lines: string[], request: KanbanGuardrailUpdateRequest) {
  const range = ensureSection(lines, "Guardrails");
  const targetLabel = normalizeGuardrailLabel(request.label);
  const nextLine = serializeGuardrailLine(request);
  for (let index = range.start + 1; index < range.end; index += 1) {
    const lineLabel = parsedGuardrailLabel(lines[index]);
    if (lineLabel && normalizeGuardrailLabel(lineLabel) === targetLabel) {
      lines[index] = nextLine;
      return nextLine;
    }
  }

  let insertAt = range.end;
  while (insertAt > range.start + 1 && lines[insertAt - 1].trim() === "") {
    insertAt -= 1;
  }
  lines.splice(insertAt, 0, nextLine);
  return nextLine;
}

export function validateKanbanGuardrailUpdateRequest(
  request: KanbanGuardrailUpdateRequest,
): string[] {
  const errors: string[] = [];
  if (!normalizeSingleLine(request.label)) errors.push("Enter a guardrail label.");
  if (!KANBAN_GUARDRAIL_STATUSES.includes(request.status)) errors.push("Choose a guardrail state.");

  const evidence = normalizeSingleLine(request.evidence);
  const reason = normalizeSingleLine(request.reason);
  if ((request.status === "passed" || request.status === "failed") && !evidence) {
    errors.push("Enter evidence for passed or failed guardrails.");
  }
  if ((request.status === "skipped" || request.status === "not-required") && !reason) {
    errors.push("Enter a reason for skipped or not-required guardrails.");
  }
  if (request.status === "needs-operator" && !reason) {
    errors.push("Enter the operator decision needed.");
  }

  return errors;
}

export function buildKanbanGuardrailUpdateFiles({
  task,
  metadata,
  existingKanbanContent,
  existingTraceContent,
  request,
  timestamp,
}: BuildKanbanGuardrailUpdateFilesInput): BuiltKanbanGuardrailUpdateFiles {
  const validationErrors = validateKanbanGuardrailUpdateRequest(request);
  if (validationErrors.length > 0) {
    throw new Error(validationErrors.join(" "));
  }

  const lines = ensureKanbanContent(task, existingKanbanContent, timestamp).split("\n");
  setSectionField(lines, "Mode", "Last updated", timestamp);
  const guardrailLine = upsertGuardrail(lines, request);

  const status = statusDisplay(request.status);
  const evidence = normalizeSingleLine(request.evidence) || "—";
  const reason = normalizeSingleLine(request.reason) || "—";
  const command = normalizeSingleLine(request.command) || "—";
  const group = normalizeSingleLine(request.group) || "—";
  const traceEntry = [
    `### ${timestamp} — Kanban guardrail: ${normalizeSingleLine(request.label)} → ${status}`,
    "",
    `- Guardrail group: ${group}`,
    `- Evidence: ${evidence}`,
    `- Reason/notes: ${reason}`,
    `- Command: ${command}`,
    request.status === "failed" || request.status === "needs-operator"
      ? "- Follow-up: use the transition modal to create structured pushback if the task must return to Coding or Analysis."
      : null,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");

  const nextAction =
    request.status === "failed"
      ? `Resolve failed guardrail: ${normalizeSingleLine(request.label)}.`
      : metadata?.handoffNextAction;
  if (nextAction) {
    setSectionField(lines, "Handoff", "Next action", nextAction);
  }

  return {
    kanbanContent: `${lines.join("\n").trimEnd()}\n`,
    traceContent: `${existingTraceContent.trimEnd()}\n\n${traceEntry}\n`,
    guardrailLine,
  };
}
