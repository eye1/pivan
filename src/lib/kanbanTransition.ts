import type { KanbanLane, KanbanMetadata, TaskSummary } from "../types";
import { formatKanbanLane } from "./kanbanBoard";
import {
  DEFAULT_KANBAN_TRANSITION_RESUME_PROMPT,
  buildKanbanTransitionResumePrompt,
} from "../promptTemplates/kanbanHandoffPrompts";
import {
  emptyKanbanMetadata,
  firstNonEmpty,
  kanbanMetadataFromTask,
  stringifyKanbanMetadata,
  toKanbanTimestamp,
} from "./kanbanJson";

export const KANBAN_TRANSITION_LANES = [
  "Intake",
  "Coding",
  "QA",
  "Review/PR",
  "Integrate",
  "Done",
] as const;

export type KanbanTransitionLane = (typeof KANBAN_TRANSITION_LANES)[number];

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
  reason: string;
  pushback?: KanbanPushbackInput;
};

export type BuildKanbanTransitionFilesInput = {
  task: TaskSummary;
  metadata: KanbanMetadata | null;
  existingKanbanContent: string | null;
  existingTraceContent: string;
  request: KanbanTransitionRequest;
  timestamp: string;
  fallbackResumePrompt?: string;
};

export type BuiltKanbanTransitionFiles = {
  kanbanContent: string;
  traceContent: string;
  transitionLine: string;
  isReturnTransition: boolean;
  previousLane: string;
};

const RETURN_TRANSITIONS = new Set(["QA→Coding", "Review/PR→Coding", "Integrate→Review/PR"]);

function normalizeLane(value: KanbanLane | null | undefined): KanbanLane {
  return value ?? "Coding";
}

function normalizeSingleLine(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function transitionKey(previousLane: string, targetLane: string) {
  return `${previousLane}→${targetLane}`;
}

export function isReturnKanbanTransition(previousLane: string, targetLane: string) {
  return RETURN_TRANSITIONS.has(transitionKey(previousLane, targetLane));
}

function deriveTransitionSubstate(targetLane: KanbanTransitionLane, isReturnTransition: boolean) {
  if (isReturnTransition) return "Returned";
  if (targetLane === "Done") return "Complete";
  return "Ready";
}

function deriveHandoffFields({
  metadata,
  targetLane,
  transitionReason,
  timestamp,
  fallbackResumePrompt,
}: {
  metadata: KanbanMetadata | null;
  targetLane: KanbanTransitionLane;
  transitionReason: string;
  timestamp: string;
  fallbackResumePrompt?: string;
}) {
  return {
    nextAction: firstNonEmpty(
      metadata?.handoffNextAction,
      `Continue ${formatKanbanLane(targetLane)} after transition: ${transitionReason}`,
    ),
    resumePrompt: firstNonEmpty(
      metadata?.handoffResumePrompt,
      fallbackResumePrompt,
      buildKanbanTransitionResumePrompt(formatKanbanLane(targetLane)),
    ),
    evidence: firstNonEmpty(
      metadata?.handoffEvidence,
      `Kanban transition recorded at ${timestamp}: ${transitionReason}`,
    ),
  };
}

export function validateKanbanTransitionRequest(
  previousLane: string,
  request: KanbanTransitionRequest,
): string[] {
  const errors: string[] = [];
  if (!KANBAN_TRANSITION_LANES.includes(request.targetLane)) errors.push("Choose a target lane.");
  if (!normalizeSingleLine(request.reason)) errors.push("Enter a transition reason.");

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

function baseTransitionMetadata(task: TaskSummary, timestamp: string): KanbanMetadata {
  return {
    ...emptyKanbanMetadata(),
    modeType: "CLI operator guided",
    autonomyLevel: "A0",
    ownerSession: "GUI transition",
    lastUpdated: toKanbanTimestamp(timestamp),
    currentLane: normalizeLane(task.kanban?.currentLane),
    substate: "Ready",
    returnCount: task.kanban?.returnCount ?? 0,
    targetReturnLane: null,
    repositories: task.kanban?.repositories ?? [],
    guardrails: [
      {
        label: "Transition evidence reviewed",
        checked: false,
        status: null,
        group: null,
        evidence: null,
        reason: null,
        command: null,
      },
    ],
    handoffNextAction: "Continue from the recorded Kanban transition.",
    handoffResumePrompt: DEFAULT_KANBAN_TRANSITION_RESUME_PROMPT,
    handoffEvidence: "Created from the Kanban board transition workflow.",
  };
}

export function buildKanbanTransitionFiles({
  task,
  metadata,
  existingKanbanContent,
  existingTraceContent,
  request,
  timestamp,
  fallbackResumePrompt,
}: BuildKanbanTransitionFilesInput): BuiltKanbanTransitionFiles {
  const existingMetadata = existingKanbanContent
    ? kanbanMetadataFromTask(task, existingKanbanContent)
    : (metadata ?? baseTransitionMetadata(task, timestamp));
  const previousLane = normalizeLane(existingMetadata.currentLane ?? metadata?.currentLane);
  const isReturnTransition = isReturnKanbanTransition(previousLane, request.targetLane);
  const validationErrors = validateKanbanTransitionRequest(previousLane, request);
  if (validationErrors.length > 0) {
    throw new Error(validationErrors.join(" "));
  }

  const returnCount =
    (existingMetadata.returnCount ?? metadata?.returnCount ?? 0) + (isReturnTransition ? 1 : 0);
  const transitionReason = normalizeSingleLine(request.reason);
  const transitionLine = `${timestamp} — ${formatKanbanLane(previousLane)} → ${formatKanbanLane(request.targetLane)} — ${transitionReason}`;
  const targetReturnLane = isReturnTransition ? request.targetLane : null;
  const derivedSubstate = deriveTransitionSubstate(request.targetLane, isReturnTransition);
  const handoff = deriveHandoffFields({
    metadata: existingMetadata,
    targetLane: request.targetLane,
    transitionReason,
    timestamp,
    fallbackResumePrompt,
  });

  const nextMetadata: KanbanMetadata = {
    ...existingMetadata,
    lastUpdated: toKanbanTimestamp(timestamp),
    currentLane: request.targetLane,
    substate: derivedSubstate,
    returnCount,
    targetReturnLane,
    handoffNextAction: handoff.nextAction,
    handoffResumePrompt: handoff.resumePrompt,
    handoffEvidence: handoff.evidence,
    transitions: [
      ...(existingMetadata.transitions ?? []),
      {
        at: toKanbanTimestamp(timestamp),
        fromLane: previousLane,
        toLane: request.targetLane,
        reason: transitionReason,
      },
    ],
  };

  if (isReturnTransition && request.pushback) {
    nextMetadata.pushback = { ...request.pushback };
  }

  const pushbackTrace =
    isReturnTransition && request.pushback
      ? [
          `- Structured pushback: failed check \`${normalizeSingleLine(request.pushback.failedCheck)}\`; observed ${normalizeSingleLine(request.pushback.observed)}; expected ${normalizeSingleLine(request.pushback.expected)}.`,
          `- Repro: ${normalizeSingleLine(request.pushback.repro)}`,
          `- Return criteria: ${normalizeSingleLine(request.pushback.returnCriteria)}`,
        ]
      : [];

  const traceEntry = [
    `### ${timestamp} — Kanban transition: ${formatKanbanLane(previousLane)} → ${formatKanbanLane(request.targetLane)}`,
    "",
    `- Transition reason: ${transitionReason}`,
    `- Derived substate: ${derivedSubstate}`,
    `- Handoff fields: preserved existing values when present; wrote JSON defaults for missing fields.`,
    ...pushbackTrace,
  ].join("\n");

  const traceContent = `${existingTraceContent.trimEnd()}\n\n${traceEntry}\n`;

  return {
    kanbanContent: stringifyKanbanMetadata(nextMetadata),
    traceContent,
    transitionLine,
    isReturnTransition,
    previousLane,
  };
}
