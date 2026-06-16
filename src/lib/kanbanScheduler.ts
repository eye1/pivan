import type { KanbanHitlGates, KanbanMetadata, TaskSummary } from "../types";
import { KANBAN_COMPACT_SAFETY_GATES, buildTaskSpecificKanbanPolicy } from "./kanbanAutonomy";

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

type KanbanSchedulerRunState = (typeof KANBAN_SCHEDULER_RUN_STATES)[number];

export type KanbanSchedulerEligibility = {
  eligible: boolean;
  reasons: string[];
};

export type KanbanStartHitlGates = KanbanHitlGates;

const DEFAULT_HITL_GATES: KanbanStartHitlGates = {
  qaManualSmoke: false,
  reviewPr: false,
};

export function normalizeKanbanStartHitlGates(
  gates: Partial<KanbanStartHitlGates> | null | undefined,
): KanbanStartHitlGates {
  return {
    qaManualSmoke: Boolean(gates?.qaManualSmoke),
    reviewPr: Boolean(gates?.reviewPr),
  };
}

function hasSelectedHitlGate(gates: KanbanStartHitlGates) {
  return gates.qaManualSmoke || gates.reviewPr;
}

type KanbanSchedulerUpdateRequest = {
  runState: KanbanSchedulerRunState;
  runId: string;
  attempt: number;
  controller: string;
  taskPath?: string | null;
  version?: string | null;
  piSession?: string | null;
  piSessionName?: string | null;
  piSessionPath?: string | null;
  continuationOf?: string | null;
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
  hitlGates?: Partial<KanbanStartHitlGates> | null;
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

const DEAD_SESSION_SIGNAL =
  "Recorded Pi RPC session is not live in the GUI; resume available by opening a clean Pi session and resuming the preserved Pi session file.";

type EffectiveSchedulerRequest = KanbanSchedulerUpdateRequest & {
  terminalSubstate?: string;
};

function normalizeSingleLine(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function normalizeLabel(value: string): string {
  return value.trim().toLowerCase();
}

function lowerTerminalSignal(request: KanbanSchedulerUpdateRequest) {
  return [
    request.lastOutcome,
    request.stopReason,
    request.nextAction,
    request.resumePrompt,
    request.evidence,
    request.traceSummary,
  ]
    .map((value) => normalizeSingleLine(value).toLowerCase())
    .filter(Boolean)
    .join(" ");
}

function formatHitlGateSummary(gates: KanbanStartHitlGates) {
  if (!hasSelectedHitlGate(gates)) {
    return "Selected HITL gates: none. Default autonomous end-to-end execution remains allowed when policy permits.";
  }

  const lines = ["Selected HITL gates for this run:"];
  if (gates.qaManualSmoke) {
    lines.push(
      "- QA manual smoke gate: run required validation and agent/app smoke first, then terminalize as needs-operator before Review/PR so the operator can perform additional manual smoke confirmation. Record evidence and exact next action.",
    );
  }
  if (gates.reviewPr) {
    lines.push(
      "- Review/PR gate: open or update the PR and wait for green CI, then terminalize as needs-operator before merge for operator review/merge approval. This explicit gate overrides safe auto-merge for this run.",
    );
  }
  lines.push(
    "Selected gates are explicit human approval requirements; do not mark the task Done or weaken false-Done prevention while a selected gate remains unsatisfied.",
  );
  return lines.join("\n");
}

function formatPolicyExceptions(metadata: KanbanMetadata | null | undefined) {
  const exceptions = buildTaskSpecificKanbanPolicy(metadata);
  const lines = [
    `Mode ${metadata?.modeType ?? "Dispatcher-managed"}; autonomy ${metadata?.autonomyLevel ?? "A3"}; lane ${metadata?.currentLane ?? "Coding"}.`,
    `Safety gates: ${KANBAN_COMPACT_SAFETY_GATES}`,
  ];
  if (exceptions.allowedActions.length > 0) {
    lines.push(`Task-specific allowed actions: ${exceptions.allowedActions.join(", ")}.`);
  }
  if (exceptions.forbiddenActions.length > 0) {
    lines.push(`Task-specific forbidden actions: ${exceptions.forbiddenActions.join(", ")}.`);
  }
  if (exceptions.stopConditions.length > 0) {
    lines.push(`Task-specific stop conditions: ${exceptions.stopConditions.join("; ")}.`);
  }
  if (
    exceptions.allowedActions.length === 0 &&
    exceptions.forbiddenActions.length === 0 &&
    exceptions.stopConditions.length === 0
  ) {
    lines.push("No task-specific policy exceptions are recorded in kanban.md.");
  }
  return lines.join("\n");
}

function hasOpenPrSignal(signal: string) {
  return (
    /\b(pr|pull request)\b/.test(signal) &&
    /(open pr|pr #[0-9]+ open|still open|remains open|unmerged|not merged|pending review|review required|required before merge)/.test(
      signal,
    )
  );
}

function hasSafeAutoMergeSignal(signal: string) {
  return /(safe auto-merge (preconditions|conditions) (are )?(satisfied|met)|safe auto-merge allowed|auto-merge allowed)/.test(
    signal,
  );
}

function hasMergeApprovalSignal(signal: string) {
  return /(merge approval (required|requested)|requested merge approval|approval required|operator approval required|explicit approval required|required before merge)/.test(
    signal,
  );
}

function hasCiFailedSignal(signal: string) {
  return (
    /\b(ci|github actions|check run|checks?)\b/.test(signal) && /(failed|failure|red)/.test(signal)
  );
}

function hasValidationFailedSignal(signal: string) {
  return (
    /(validation|smoke|test|guardrail|lint|typecheck|type check)/.test(signal) &&
    /(failed|failure|red)/.test(signal)
  );
}

function withLastOutcomePrefix(
  request: KanbanSchedulerUpdateRequest,
  prefix: string,
): KanbanSchedulerUpdateRequest {
  const outcome = normalizeSingleLine(request.lastOutcome) || request.runState;
  return {
    ...request,
    lastOutcome: outcome.toLowerCase().startsWith(prefix.toLowerCase())
      ? outcome
      : `${prefix}: ${outcome}`,
  };
}

function effectiveSchedulerRequest(
  request: KanbanSchedulerUpdateRequest,
): EffectiveSchedulerRequest {
  const signal = lowerTerminalSignal(request);
  const mergeApproval = hasMergeApprovalSignal(signal);
  const safeAutoMerge = hasSafeAutoMergeSignal(signal);
  const openPr = hasOpenPrSignal(signal) && !safeAutoMerge;

  if (request.runState === "succeeded" && (openPr || mergeApproval)) {
    const guarded = withLastOutcomePrefix(
      request,
      openPr ? "Open/unmerged PR prevents Done" : "Merge approval required before Done",
    );
    return {
      ...guarded,
      runState: "needs-operator",
      terminalSubstate: openPr ? "PR open" : "Merge approval required",
    };
  }

  if (request.runState === "needs-operator" && (openPr || mergeApproval)) {
    return {
      ...request,
      terminalSubstate: openPr ? "PR open" : "Merge approval required",
    };
  }

  if (request.runState === "failed" && hasCiFailedSignal(signal)) {
    return { ...request, terminalSubstate: "CI failed" };
  }

  if (request.runState === "failed" && hasValidationFailedSignal(signal)) {
    return { ...request, terminalSubstate: "Validation failed" };
  }

  return request;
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

function insertSectionField(lines: string[], range: { start: number; end: number }, line: string) {
  let insertAt = range.end;
  while (insertAt > range.start + 1 && lines[insertAt - 1].trim() === "") insertAt -= 1;
  lines.splice(insertAt, 0, line);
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

  insertSectionField(lines, range, nextLine);
}

function removeSectionField(lines: string[], sectionTitle: string, label: string) {
  const range = findSectionRange(lines, sectionTitle);
  if (!range) return;
  const targetPrefix = `**${label}:**`;
  for (let index = range.end - 1; index > range.start; index -= 1) {
    if (lines[index].startsWith(targetPrefix)) {
      lines.splice(index, 1);
    }
  }
}

function setOptionalSectionField(
  lines: string[],
  sectionTitle: string,
  label: string,
  value: string | null | undefined,
) {
  const normalized = normalizeSingleLine(value);
  if (!normalized || normalized === "none") {
    removeSectionField(lines, sectionTitle, label);
    return;
  }
  setSectionField(lines, sectionTitle, label, normalized);
}

function setPolicyExceptionFields(lines: string[], metadata: KanbanMetadata | null | undefined) {
  const exceptions = buildTaskSpecificKanbanPolicy(metadata);
  const policyFields = [
    ["Allowed actions", exceptions.allowedActions.join("; ")],
    ["Forbidden actions", exceptions.forbiddenActions.join("; ")],
    ["Stop conditions", exceptions.stopConditions.join("; ")],
  ] as const;
  for (const [label, value] of policyFields) {
    if (value) setSectionField(lines, "Mode", label, value);
    else removeSectionField(lines, "Mode", label);
  }
  removeSectionField(lines, "Mode", "Persona");
  removeSectionField(lines, "Mode", "Lane persona");
  removeSectionField(lines, "Mode", "Time/budget");
  removeSectionField(lines, "Mode", "Time budget");
}

function ensureSectionFieldDefault(
  lines: string[],
  sectionTitle: string,
  label: string,
  value: string,
) {
  const range = ensureSection(lines, sectionTitle);
  const targetPrefix = `**${label}:**`;
  const exists = lines
    .slice(range.start + 1, range.end)
    .some((candidate) => candidate.startsWith(targetPrefix));
  if (!exists) insertSectionField(lines, range, `${targetPrefix} ${normalizeSingleLine(value)}`);
}

function getSectionField(content: string, sectionTitle: string, label: string): string | null {
  const lines = content.split("\n");
  const range = findSectionRange(lines, sectionTitle);
  if (!range) return null;
  const targetPrefix = `**${label}:**`;
  const line = lines
    .slice(range.start + 1, range.end)
    .find((candidate) => candidate.startsWith(targetPrefix));
  return line ? normalizeSingleLine(line.slice(targetPrefix.length)) : null;
}

export function assertKanbanFinalizationState(kanbanContent: string) {
  const runState = getSectionField(kanbanContent, "Scheduler", "Run state");
  if (runState !== "succeeded") return;

  const lane = getSectionField(kanbanContent, "Lane", "Current lane");
  const substate = getSectionField(kanbanContent, "Lane", "Substate");
  const normalizedSubstate = normalizeLabel(substate ?? "");
  if (lane !== "Done" || !["complete", "done"].includes(normalizedSubstate)) {
    throw new Error(
      `Finalized Kanban runs must re-read as Current lane: Done and Substate: Complete/Done; got lane=${lane ?? "missing"}, substate=${substate ?? "missing"}.`,
    );
  }
}

function buildPrBodyBacklinkBlock(task: TaskSummary) {
  const checklistPath = `${task.path}/${task.latestVersion ?? "v1"}/checklist.md`;
  return `## RepoHub task\n\n- Task: ${task.id} — ${task.slug}\n- Checklist: ${checklistPath}\n- Task folder: ${task.path}`;
}

function baseKanbanTemplate(task: TaskSummary, timestamp: string) {
  return `# Kanban Metadata — ${task.id} ${task.slug}

## Mode

**Type:** Dispatcher-managed
**Autonomy level:** A3
**Last updated:** ${timestamp}

## Lane

**Current lane:** Coding
**Substate:** Ready
**Return count:** 0
**Target return lane:** none

## Repo/branch/PR

**Repo(s):** pending
**Base branch:** pending
**Feature branch:** pending
**PR:** pending
**PR number:** pending
**PR URL:** pending
**PR state:** pending
**PR CI:** pending
**PR task link:** pending
**Deploy target:** none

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

type KanbanPiSessionLink = {
  rpcSessionId: string | null;
  cockpitSessionId: number | null;
};

export type KanbanSessionTraceability = {
  activeRecordedRun: boolean;
  liveLinkedSession: boolean;
  resumeAvailable: boolean;
  reason: string | null;
  runId: string | null;
  piSession: string | null;
  piSessionName: string | null;
  piSessionPath: string | null;
  rpcSessionId: string | null;
  cockpitSessionId: number | null;
};

function parseKanbanPiSessionLink(value: string | null | undefined): KanbanPiSessionLink {
  const normalized = normalizeSingleLine(value);
  if (!normalized || normalized === "none") return { rpcSessionId: null, cockpitSessionId: null };
  const cockpitMatch = /(?:^|\s)cockpit:(\d+)(?:\s|$)/.exec(normalized);
  const rpcSessionId = normalized.split(/\s+/)[0] || null;
  return {
    rpcSessionId,
    cockpitSessionId: cockpitMatch ? Number(cockpitMatch[1]) : null,
  };
}

export function deriveKanbanSessionTraceability(
  task: TaskSummary,
  liveCockpitSessionIds: number[] = [],
): KanbanSessionTraceability {
  const scheduler = task.kanban?.scheduler ?? null;
  const runState = normalizeSingleLine(scheduler?.runState) as KanbanSchedulerRunState;
  const piSession = normalizeSingleLine(scheduler?.piSession);
  const link = parseKanbanPiSessionLink(piSession);
  const activeRecordedRun = ACTIVE_DISPATCHER_STATES.has(runState);
  const liveLinkedSession = Boolean(
    link.cockpitSessionId !== null && liveCockpitSessionIds.includes(link.cockpitSessionId),
  );
  const signal = [task.kanban?.substate, scheduler?.lastOutcome, task.kanban?.handoffResumePrompt]
    .map((value) => normalizeSingleLine(value).toLowerCase())
    .join(" ");
  const explicitInterrupted =
    signal.includes("resume available") ||
    signal.includes("not live") ||
    signal.includes("interrupted") ||
    signal.includes("preserved pi session");
  const resumeAvailable = Boolean(
    piSession && ((activeRecordedRun && !liveLinkedSession) || explicitInterrupted),
  );

  return {
    activeRecordedRun,
    liveLinkedSession,
    resumeAvailable,
    reason: resumeAvailable
      ? activeRecordedRun && !liveLinkedSession
        ? DEAD_SESSION_SIGNAL
        : "Recorded run is interrupted; resume available."
      : null,
    runId: scheduler?.runId ?? null,
    piSession: piSession || null,
    piSessionName: scheduler?.piSessionName ?? null,
    piSessionPath: scheduler?.piSessionPath ?? null,
    rpcSessionId: link.rpcSessionId,
    cockpitSessionId: link.cockpitSessionId,
  };
}

export function buildKanbanResumeDispatcherPrompt({
  task,
  metadata,
  runId,
  deadline,
  previousPiSession,
  sessionPath,
  rpcSessionId,
}: {
  task: TaskSummary;
  metadata: KanbanMetadata | null | undefined;
  runId: string;
  deadline: string;
  previousPiSession: string;
  sessionPath: string;
  rpcSessionId: string;
}) {
  const latestVersion = task.latestVersion ?? "latest";
  const taskVersionPath = task.latestVersion
    ? `${task.path}/${task.latestVersion}`
    : `${task.path}/<latest-vN>`;
  const transitionCommand =
    'python3 repos/repohub-gui/scripts/kanban_session_transition.py <task-or-vN-path> --phase coding|qa|review-pr|needs-operator|ci-failed|validation-failed|blocked|done --next-action "..." --evidence "..."';
  const terminalVerifierCommand =
    "python3 scripts/rh-kanban-terminal-state.py --soft-exit <task-or-vN-path> [--pr-json <file>]";

  return `You are continuing a preserved RepoHub Kanban Pi session after GUI/process interruption. Follow CLAUDE.md and the canonical RepoHub task workflow; do not invent a separate Kanban workflow or start another worker.

Task: ${task.id} ${task.slug}
Task path: ${task.path}
Version: ${latestVersion}
Version path: ${taskVersionPath}
Run ID: ${runId}
Resumed Pi session file: ${sessionPath}
Clean GUI Pi RPC session: ${rpcSessionId}
Previous GUI session link: ${previousPiSession}
Lane: ${metadata?.currentLane ?? "Coding"}
Deadline: ${deadline}

The GUI opened a clean Pi RPC shell and resumed the preserved Pi session file with /resume (resume_session). Prior Pi model context is available through the resumed Pi session; do not treat this as a brand-new replacement context.

Read first: ${taskVersionPath}/checklist.md, ${taskVersionPath}/plan.md, ${taskVersionPath}/trace.md, and ${taskVersionPath}/kanban.md. These canonical task files are the task truth; kanban.md is only operational state and must stay aligned with reality.

Continue the unfinished checklist/plan work directly. Planning and analysis are implicit prerequisites of ticket creation, not separate Kanban lanes; still read plan.md and understand scope before editing. Keep trace.md and checklist.md current after meaningful changes, and use this helper for Kanban lane changes when available:
${transitionCommand}

When automatic visual smoke captured screenshots, include them in the PR body/comment before terminalization using GitHub-renderable image links where possible. If upload/linking is unavailable or fails, state the explicit skip/fallback reason and artifact paths in the PR evidence.

Before any terminal Kanban state (Done, Done evidence pending, needs-operator, failed, or blocked), run the terminal verifier and route by its printed RESULT:
${terminalVerifierCommand}

Preserve default harness behavior: complete end-to-end without bothering the user when policy allows; stop only for real blockers/gates such as unsafe branch state, missing credentials/network, validation/smoke failure, CI failure, open/unmerged PR without safe auto-merge, deploy/protected-branch/bypass requests, or explicit human approval requirements.`;
}

export function buildMissingSessionReconciliationRequest({
  task,
  timestamp,
  deadlineExceeded = false,
}: {
  task: TaskSummary;
  timestamp: string;
  deadlineExceeded?: boolean;
}): KanbanSchedulerUpdateRequest | null {
  const scheduler = task.kanban?.scheduler;
  if (!scheduler?.runId || !scheduler.piSession) return null;
  const runState = normalizeSingleLine(scheduler.runState) as KanbanSchedulerRunState;
  if (!ACTIVE_DISPATCHER_STATES.has(runState)) return null;
  const outcome = deadlineExceeded
    ? `Recorded Pi RPC session ${scheduler.piSession} missed its deadline; resume requires operator review.`
    : `Recorded Pi RPC session ${scheduler.piSession} is not live in the GUI; resume available by opening a clean Pi session and resuming the preserved Pi session file.`;
  return {
    runState: deadlineExceeded ? "timeout" : "needs-operator",
    runId: scheduler.runId,
    attempt: scheduler.attempt ?? 1,
    controller: scheduler.controller ?? "gui-kanban-one-click",
    taskPath: scheduler.taskPath ?? task.path,
    version: scheduler.version ?? task.latestVersion,
    piSession: scheduler.piSession,
    piSessionName: scheduler.piSessionName,
    piSessionPath: scheduler.piSessionPath,
    deadline: scheduler.deadline,
    lastHeartbeat: timestamp,
    stopReason: outcome,
    lastOutcome: outcome,
    nextAction:
      "Resume task run or review the interrupted Pi RPC session before starting another run.",
    resumePrompt: `Resume ${task.id} run ${scheduler.runId} by opening a clean Pi session, issuing /resume for the preserved Pi session file, then reading checklist.md, plan.md, trace.md, and kanban.md.`,
    evidence: outcome,
    traceSummary: `Kanban reconciliation marked run ${scheduler.runId} as ${deadlineExceeded ? "timeout" : "interrupted"}: ${outcome}`,
  };
}

export function buildSingleCardDispatcherPrompt({
  task,
  metadata,
  runId,
  deadline,
  hitlGates = DEFAULT_HITL_GATES,
}: {
  task: TaskSummary;
  metadata: KanbanMetadata | null | undefined;
  runId: string;
  deadline: string;
  hitlGates?: Partial<KanbanStartHitlGates> | null;
}) {
  const policySummary = formatPolicyExceptions(metadata);
  const selectedHitlGates = normalizeKanbanStartHitlGates(hitlGates);
  const hitlGateSummary = formatHitlGateSummary(selectedHitlGates);
  const latestVersion = task.latestVersion ?? "latest";
  const taskVersionPath = task.latestVersion
    ? `${task.path}/${task.latestVersion}`
    : `${task.path}/<latest-vN>`;
  const transitionCommand =
    'python3 repos/repohub-gui/scripts/kanban_session_transition.py <task-or-vN-path> --phase coding|qa|review-pr|needs-operator|ci-failed|validation-failed|blocked|done --next-action "..." --evidence "..."';
  const worktreeCommand = `repos/repohub-gui/scripts/task_worktree.sh --task ${task.id}-${task.slug}`;
  const prHelperCommand = 'scripts/task_pr.sh --title "<task title>" --body-file <pr-body.md>';
  const terminalVerifierCommand =
    "python3 scripts/rh-kanban-terminal-state.py --soft-exit <task-or-vN-path> [--pr-json <file>]";

  return `You are the single RepoHub Kanban task-run session for ${task.id} ${task.slug}. Follow CLAUDE.md and the canonical RepoHub task workflow. Do not invent a separate Kanban workflow, phase plan, or handoff theater; execute the existing checklist/plan end-to-end in this one visible Pi RPC session when policy allows, and stop only for real blockers/gates.

Task: ${task.id} ${task.slug}
Task path: ${task.path}
Version: ${latestVersion}
Version path: ${taskVersionPath}
Run ID: ${runId}
Lane: ${metadata?.currentLane ?? "Coding"}
Session model: one Pi RPC session for this task
Deadline: ${deadline}

Policy summary:
${policySummary}

HITL gate selection:
${hitlGateSummary}

Read first:
1. ${taskVersionPath}/checklist.md
2. ${taskVersionPath}/plan.md
3. ${taskVersionPath}/trace.md
4. ${taskVersionPath}/kanban.md

These canonical task files are the task truth. Kanban is only operational state and must stay aligned with reality.

Kanban-specific execution notes:
- Execute the next unfinished checklist/plan work directly; do not ask the operator unless a real blocker/gate occurs.
- Treat planning and analysis as implicit prerequisites of ticket creation, not separate Kanban lanes; still read plan.md and understand the task scope before editing.
- For source changes, follow the active task/epic branch, PR, validation, smoke, and release-note policy. For E0007 GUI source changes, prefer the canonical worktree helper before source edits: ${worktreeCommand}. It resolves absolute paths under repos/_worktrees/repohub-gui/, prints branch/base/worktree facts to record in task state, and keeps the primary checkout on main.
- For RepoHub GUI PR creation, prefer the local helper from the task worktree after committing reviewed source changes: ${prHelperCommand}. It must create/update without gh pr create --json, then query metadata with gh pr view --json.
- For E0007 GUI source changes, include the required dev-app smoke. When the changed behavior has a visual surface, record a valid screenshot path; repeated screenshot failures are not completion evidence unless there is an explicit operator-approved blocker/fallback with helper diagnostics.
- When automatic visual smoke captured screenshots, include them in the PR body/comment before terminalization using GitHub-renderable image links where possible. If upload/linking is unavailable or fails, state the explicit skip/fallback reason and artifact paths in the PR evidence.
- After each meaningful change or discovery, update trace.md/checklist.md using only canonical checklist statuses: 🟡 Not started, 🟡 In progress, ✅ Done, 🔴 Blocked, ❌ Cancelled.
- Keep kanban.md current with run state, lane/substate, linked session, next action, evidence, PR metadata, and blockers. For phase/lane moves, prefer:
${transitionCommand}
- When opening or updating the task PR, include this backlink section so GitHub → task navigation is reliable:

${buildPrBodyBacklinkBlock(task)}

Terminalization:
- Do not leave terminal states in Coding and do not start another worker/session.
- Before any terminal Kanban state (Done, Done evidence pending, needs-operator, failed, or blocked), run the workspace terminal verifier and route by its printed RESULT:
${terminalVerifierCommand}
- RESULT close-eligible: run the normal close ceremony when no explicit human gate remains; if a human gate remains, set needs-operator with the exact gate.
- RESULT needs-operator, failed, or blocked: set kanban.md to the exact gate with evidence and next action.
- RESULT safe-to-continue: continue the unfinished task work.
- Never deploy, alter protected branches, or bypass failed checks/guardrails unless explicitly approved.`;
}

function setHitlGateFields(
  lines: string[],
  gates: Partial<KanbanStartHitlGates> | null | undefined,
) {
  const normalized = normalizeKanbanStartHitlGates(gates);
  setSectionField(
    lines,
    "HITL Gates",
    "QA manual smoke",
    normalized.qaManualSmoke ? "selected" : "not selected",
  );
  setSectionField(
    lines,
    "HITL Gates",
    "Review/PR approval",
    normalized.reviewPr ? "selected" : "not selected",
  );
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

  const effectiveRequest = effectiveSchedulerRequest(request);
  const lines = ensureKanbanContent(task, existingKanbanContent, timestamp).split("\n");
  setSectionField(lines, "Mode", "Type", "Dispatcher-managed");
  setSectionField(lines, "Mode", "Autonomy level", "A3");
  removeSectionField(lines, "Mode", "Owner/session");
  setPolicyExceptionFields(lines, task.kanban ?? null);
  setSectionField(lines, "Mode", "Last updated", timestamp);
  setHitlGateFields(lines, effectiveRequest.hitlGates);
  ensureSectionFieldDefault(lines, "Repo/branch/PR", "Repo(s)", "pending");
  ensureSectionFieldDefault(lines, "Repo/branch/PR", "Base branch", "pending");
  ensureSectionFieldDefault(lines, "Repo/branch/PR", "Feature branch", "pending");
  ensureSectionFieldDefault(lines, "Repo/branch/PR", "PR", "pending");
  ensureSectionFieldDefault(lines, "Repo/branch/PR", "PR number", "pending");
  ensureSectionFieldDefault(lines, "Repo/branch/PR", "PR URL", "pending");
  ensureSectionFieldDefault(lines, "Repo/branch/PR", "PR state", "pending");
  ensureSectionFieldDefault(lines, "Repo/branch/PR", "PR CI", "pending");
  ensureSectionFieldDefault(lines, "Repo/branch/PR", "PR task link", "pending");
  ensureSectionFieldDefault(lines, "Repo/branch/PR", "Deploy target", "none");
  setSectionField(lines, "Scheduler", "Run state", effectiveRequest.runState);
  setSectionField(lines, "Scheduler", "Run ID", effectiveRequest.runId);
  setSectionField(lines, "Scheduler", "Attempt", String(effectiveRequest.attempt));
  setSectionField(lines, "Scheduler", "Controller", effectiveRequest.controller);
  setSectionField(lines, "Scheduler", "Task path", effectiveRequest.taskPath ?? task.path);
  setSectionField(
    lines,
    "Scheduler",
    "Version",
    effectiveRequest.version ?? task.latestVersion ?? "none",
  );
  setSectionField(lines, "Scheduler", "Pi session", effectiveRequest.piSession ?? "none");
  if (effectiveRequest.piSessionName) {
    setSectionField(lines, "Scheduler", "Pi session name", effectiveRequest.piSessionName);
  }
  if (effectiveRequest.piSessionPath) {
    setSectionField(lines, "Scheduler", "Pi session path", effectiveRequest.piSessionPath);
  }
  if (effectiveRequest.continuationOf) {
    setSectionField(lines, "Scheduler", "Continuation of", effectiveRequest.continuationOf);
  }
  setSectionField(lines, "Scheduler", "Started", timestamp);
  setSectionField(lines, "Scheduler", "Deadline", effectiveRequest.deadline ?? "none");
  setSectionField(
    lines,
    "Scheduler",
    "Last heartbeat",
    effectiveRequest.lastHeartbeat ?? timestamp,
  );
  if (effectiveRequest.pauseRequested) {
    setSectionField(lines, "Scheduler", "Pause requested", "yes");
  } else {
    removeSectionField(lines, "Scheduler", "Pause requested");
  }
  if (effectiveRequest.stopRequested) {
    setSectionField(lines, "Scheduler", "Stop requested", "yes");
  } else {
    removeSectionField(lines, "Scheduler", "Stop requested");
  }
  setOptionalSectionField(lines, "Scheduler", "Stop reason", effectiveRequest.stopReason);
  setSectionField(lines, "Scheduler", "Last outcome", effectiveRequest.lastOutcome ?? "none");
  setSectionField(lines, "Lane", "Current lane", laneForRunState(effectiveRequest.runState));
  setSectionField(lines, "Lane", "Substate", substateForRunState(effectiveRequest));
  setSectionField(lines, "Handoff", "Next action", effectiveRequest.nextAction);
  setSectionField(lines, "Handoff", "Resume prompt", effectiveRequest.resumePrompt);
  setSectionField(
    lines,
    "Handoff",
    "Evidence",
    effectiveRequest.evidence || `Scheduler run ${effectiveRequest.runId}`,
  );

  if (["needs-operator", "failed", "timeout", "blocked"].includes(effectiveRequest.runState)) {
    const evidence = effectiveRequest.evidence || `Scheduler run ${effectiveRequest.runId}`;
    const outcome = effectiveRequest.lastOutcome ?? effectiveRequest.runState;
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

  const kanbanContent = lines.join("\n").trimEnd() + "\n";
  assertKanbanFinalizationState(kanbanContent);

  return {
    kanbanContent,
    traceContent: appendTraceCheckpoint(
      existingTraceContent,
      timestamp,
      effectiveRequest.traceSummary,
    ),
  };
}

function laneForRunState(runState: KanbanSchedulerRunState) {
  if (["queued", "preflight", "starting", "running", "handoff-writing"].includes(runState)) {
    return "Coding";
  }
  if (runState === "succeeded") return "Done";
  if (["blocked", "needs-operator", "failed", "timeout", "cancelled"].includes(runState)) {
    return "Review/PR";
  }
  return "Coding";
}

function substateForRunState(request: EffectiveSchedulerRequest) {
  if (request.terminalSubstate) return request.terminalSubstate;
  if (
    ["queued", "preflight", "starting", "running", "handoff-writing"].includes(request.runState)
  ) {
    return "Running";
  }
  if (["blocked"].includes(request.runState)) return "Blocked";
  if (request.runState === "failed") return "Validation failed";
  if (["needs-operator", "timeout", "cancelled"].includes(request.runState)) {
    return "Needs operator";
  }
  if (request.runState === "succeeded") return "Complete";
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
