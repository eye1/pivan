import type { KanbanMetadata, TaskSummary } from "../types";

export const KANBAN_TRANSITION_LANES = [
  "Intake",
  "Plan",
  "Analysis",
  "Coding",
  "QA",
  "Review/PR",
  "Integrate",
  "Done",
] as const;

export const KANBAN_TRANSITION_SUBSTATES = [
  "Ready",
  "Running",
  "Needs operator",
  "Blocked",
  "Returned",
  "Failed guardrail",
  "Waiting external",
  "Complete",
] as const;

export type KanbanTransitionLane = (typeof KANBAN_TRANSITION_LANES)[number];
export type KanbanTransitionSubstate = (typeof KANBAN_TRANSITION_SUBSTATES)[number];

export type KanbanPushbackInput = {
  failedCheck: string;
  observed: string;
  expected: string;
  repro: string;
  evidence: string;
  returnCriteria: string;
};

export type KanbanTransitionRequest = {
  targetLane: KanbanTransitionLane;
  substate: KanbanTransitionSubstate;
  reason: string;
  nextAction: string;
  resumePrompt: string;
  evidence: string;
  pushback?: KanbanPushbackInput;
};

export type BuildKanbanTransitionFilesInput = {
  task: TaskSummary;
  metadata: KanbanMetadata | null;
  existingKanbanContent: string | null;
  existingTraceContent: string;
  request: KanbanTransitionRequest;
  timestamp: string;
};

export type BuiltKanbanTransitionFiles = {
  kanbanContent: string;
  traceContent: string;
  transitionLine: string;
  isReturnTransition: boolean;
  previousLane: string;
};

const RETURN_TRANSITIONS = new Set([
  "QA→Coding",
  "QA→Analysis",
  "Review/PR→Coding",
  "Integrate→Review/PR",
]);

function normalizeLane(value: string | null | undefined): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : "unknown";
}

function normalizeSingleLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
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

function appendSectionBullet(lines: string[], sectionTitle: string, value: string) {
  const range = ensureSection(lines, sectionTitle);
  let insertAt = range.end;
  while (insertAt > range.start + 1 && lines[insertAt - 1].trim() === "") {
    insertAt -= 1;
  }
  lines.splice(insertAt, 0, `- ${normalizeSingleLine(value)}`);
}

function sectionHasBody(lines: string[], sectionTitle: string) {
  const range = findSectionRange(lines, sectionTitle);
  if (!range) return false;
  return lines.slice(range.start + 1, range.end).some((line) => line.trim().length > 0);
}

function baseKanbanTemplate(task: TaskSummary, timestamp: string) {
  return `# Kanban Metadata — ${task.id} ${task.slug}

## Mode

**Type:** CLI operator guided
**Autonomy level:** A0
**Owner/session:** GUI transition
**Last updated:** ${timestamp}

## Lane

**Current lane:** ${normalizeLane(task.kanban?.currentLane)}
**Substate:** Ready
**Return count:** ${task.kanban?.returnCount ?? 0}
**Target return lane:** none

## Repo/branch/PR

**Repo(s):** repohub-gui
**Base branch:** origin/main
**Feature branch:** none
**PR:** none
**Deploy target:** none

## Guardrails

- [ ] Transition evidence reviewed

## Handoff

**Next action:** Continue from the recorded Kanban transition.
**Resume prompt:** Open the task cockpit and read the latest trace checkpoint.
**Evidence:** Created from the Kanban board transition workflow.

## Transitions
`;
}

function ensureKanbanContent(task: TaskSummary, existingContent: string | null, timestamp: string) {
  const trimmed = existingContent?.trimEnd();
  if (trimmed) return trimmed;
  return baseKanbanTemplate(task, timestamp).trimEnd();
}

function transitionKey(previousLane: string, targetLane: string) {
  return `${previousLane}→${targetLane}`;
}

export function isReturnKanbanTransition(previousLane: string, targetLane: string) {
  return RETURN_TRANSITIONS.has(transitionKey(previousLane, targetLane));
}

export function validateKanbanTransitionRequest(
  previousLane: string,
  request: KanbanTransitionRequest,
): string[] {
  const errors: string[] = [];
  if (!KANBAN_TRANSITION_LANES.includes(request.targetLane)) errors.push("Choose a target lane.");
  if (!KANBAN_TRANSITION_SUBSTATES.includes(request.substate)) errors.push("Choose a substate.");
  if (!normalizeSingleLine(request.reason)) errors.push("Enter a transition reason.");
  if (!normalizeSingleLine(request.nextAction)) errors.push("Enter the next action.");
  if (!normalizeSingleLine(request.resumePrompt)) errors.push("Enter a resume prompt.");
  if (!normalizeSingleLine(request.evidence)) errors.push("Enter evidence for the transition.");

  if (isReturnKanbanTransition(previousLane, request.targetLane)) {
    const pushback = request.pushback;
    const requiredFields: Array<[keyof KanbanPushbackInput, string]> = [
      ["failedCheck", "failed check"],
      ["observed", "observed result"],
      ["expected", "expected result"],
      ["repro", "repro steps"],
      ["evidence", "pushback evidence"],
      ["returnCriteria", "return criteria"],
    ];
    requiredFields.forEach(([key, label]) => {
      if (!normalizeSingleLine(pushback?.[key] ?? "")) errors.push(`Enter ${label}.`);
    });
  }

  return errors;
}

export function buildKanbanTransitionFiles({
  task,
  metadata,
  existingKanbanContent,
  existingTraceContent,
  request,
  timestamp,
}: BuildKanbanTransitionFilesInput): BuiltKanbanTransitionFiles {
  const previousLane = normalizeLane(metadata?.currentLane);
  const isReturnTransition = isReturnKanbanTransition(previousLane, request.targetLane);
  const validationErrors = validateKanbanTransitionRequest(previousLane, request);
  if (validationErrors.length > 0) {
    throw new Error(validationErrors.join(" "));
  }

  const returnCount = (metadata?.returnCount ?? 0) + (isReturnTransition ? 1 : 0);
  const transitionReason = normalizeSingleLine(request.reason);
  const transitionLine = `${timestamp} — ${previousLane} → ${request.targetLane} — ${transitionReason}`;
  const targetReturnLane = isReturnTransition ? request.targetLane : "none";
  const lines = ensureKanbanContent(task, existingKanbanContent, timestamp).split("\n");

  setSectionField(lines, "Mode", "Last updated", timestamp);
  setSectionField(lines, "Lane", "Current lane", request.targetLane);
  setSectionField(lines, "Lane", "Substate", request.substate);
  setSectionField(lines, "Lane", "Return count", String(returnCount));
  setSectionField(lines, "Lane", "Target return lane", targetReturnLane);
  setSectionField(lines, "Handoff", "Next action", request.nextAction);
  setSectionField(lines, "Handoff", "Resume prompt", request.resumePrompt);
  setSectionField(lines, "Handoff", "Evidence", request.evidence);

  if (isReturnTransition && request.pushback) {
    setSectionField(lines, "Pushback", "Failed check", request.pushback.failedCheck);
    setSectionField(lines, "Pushback", "Observed", request.pushback.observed);
    setSectionField(lines, "Pushback", "Expected", request.pushback.expected);
    setSectionField(lines, "Pushback", "Repro", request.pushback.repro);
    setSectionField(lines, "Pushback", "Evidence", request.pushback.evidence);
    setSectionField(lines, "Pushback", "Return criteria", request.pushback.returnCriteria);
  }

  appendSectionBullet(lines, "Transitions", transitionLine);

  const pushbackTrace =
    isReturnTransition && request.pushback
      ? [
          `- Structured pushback: failed check \`${normalizeSingleLine(request.pushback.failedCheck)}\`; observed ${normalizeSingleLine(request.pushback.observed)}; expected ${normalizeSingleLine(request.pushback.expected)}.`,
          `- Repro: ${normalizeSingleLine(request.pushback.repro)}`,
          `- Return criteria: ${normalizeSingleLine(request.pushback.returnCriteria)}`,
        ]
      : [];

  const traceEntry = [
    `### ${timestamp} — Kanban transition: ${previousLane} → ${request.targetLane}`,
    "",
    `- Transition reason: ${transitionReason}`,
    `- Substate: ${request.substate}`,
    `- Handoff next action: ${normalizeSingleLine(request.nextAction)}`,
    `- Resume prompt: ${normalizeSingleLine(request.resumePrompt)}`,
    `- Evidence: ${normalizeSingleLine(request.evidence)}`,
    ...pushbackTrace,
  ].join("\n");

  const traceContent = `${existingTraceContent.trimEnd()}\n\n${traceEntry}\n`;

  if (!sectionHasBody(lines, "Transitions")) {
    appendSectionBullet(lines, "Transitions", transitionLine);
  }

  return {
    kanbanContent: `${lines.join("\n").trimEnd()}\n`,
    traceContent,
    transitionLine,
    isReturnTransition,
    previousLane,
  };
}
