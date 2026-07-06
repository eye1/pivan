import type { TaskSummary } from "../types";
import {
  DEFAULT_KANBAN_START_EVIDENCE,
  DEFAULT_KANBAN_START_NEXT_ACTION,
  DEFAULT_KANBAN_START_RESUME_PROMPT,
} from "../promptTemplates/kanbanHandoffPrompts";
import { buildTaskSpecificKanbanPolicy } from "./kanbanAutonomy";
import {
  KANBAN_SCHEDULER_RUN_STATES,
  type BuildKanbanSchedulerFilesInput,
  type BuiltKanbanSchedulerFiles,
  type EffectiveSchedulerRequest,
  type KanbanStartHitlGates,
} from "./kanbanSchedulerTypes";
import {
  effectiveSchedulerRequest,
  normalizeKanbanStartHitlGates,
  normalizeLabel,
  normalizeSingleLine,
} from "./kanbanSchedulerPolicy";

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

function setPolicyExceptionFields(lines: string[], task: TaskSummary) {
  const exceptions = buildTaskSpecificKanbanPolicy(task.kanban ?? null);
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

function formatSchedulerCostFieldValue(cost: number): string | null {
  if (!Number.isFinite(cost) || cost < 0) return null;
  if (cost === 0) return "0";
  return cost.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
}

export function updateKanbanSchedulerSessionCostContent({
  existingKanbanContent,
  cost,
  runId,
  rpcSessionId,
}: {
  existingKanbanContent: string;
  cost: number;
  runId: string;
  rpcSessionId: string;
}): string {
  const costValue = formatSchedulerCostFieldValue(cost);
  if (costValue === null) return existingKanbanContent;
  if (getSectionField(existingKanbanContent, "Scheduler", "Run ID") !== runId) {
    return existingKanbanContent;
  }
  const piSession = getSectionField(existingKanbanContent, "Scheduler", "Pi session") ?? "";
  if (!piSession.split(/\s+/).includes(rpcSessionId)) return existingKanbanContent;

  const lines = existingKanbanContent.trimEnd().split("\n");
  setSectionField(lines, "Scheduler", "Session cost (USD)", costValue);
  return lines.join("\n").trimEnd() + "\n";
}

function succeededTerminalHandoffSignal(request: EffectiveSchedulerRequest) {
  return [
    request.evidence,
    request.lastOutcome,
    request.nextAction,
    request.resumePrompt,
    request.traceSummary,
  ]
    .map((value) => normalizeSingleLine(value))
    .filter(Boolean)
    .join("\n");
}

function hasPrUrlOrNoPrRationale(signal: string) {
  return (
    /https:\/\/github\.com\/\S+\/pull\/\d+\b/.test(signal) ||
    /\bPR:\s*N\/A\s*[—-]\s*\S/.test(signal)
  );
}

function assertSucceededTerminalHandoffPrEvidence(request: EffectiveSchedulerRequest) {
  if (request.runState !== "succeeded") return;
  const signal = succeededTerminalHandoffSignal(request);
  if (hasPrUrlOrNoPrRationale(signal)) return;
  throw new Error(
    "Succeeded Kanban terminal handoff evidence must include a GitHub PR URL or `PR: N/A — <reason>`.",
  );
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

**Next action:** ${DEFAULT_KANBAN_START_NEXT_ACTION}
**Resume prompt:** ${DEFAULT_KANBAN_START_RESUME_PROMPT}
**Evidence:** ${DEFAULT_KANBAN_START_EVIDENCE}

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

function traceSummaryWithExecutionModel(request: EffectiveSchedulerRequest) {
  const summary = normalizeSingleLine(request.traceSummary);
  const executionModel = normalizeSingleLine(request.executionModel);
  if (!executionModel || /execution model:/i.test(summary)) return summary;
  return `${summary} Execution model: ${executionModel}.`;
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
  assertSucceededTerminalHandoffPrEvidence(effectiveRequest);
  const lines = ensureKanbanContent(task, existingKanbanContent, timestamp).split("\n");
  setSectionField(lines, "Mode", "Type", "Dispatcher-managed");
  setSectionField(lines, "Mode", "Autonomy level", "A3");
  removeSectionField(lines, "Mode", "Owner/session");
  setPolicyExceptionFields(lines, task);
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
  setOptionalSectionField(lines, "Scheduler", "Execution model", effectiveRequest.executionModel);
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
      traceSummaryWithExecutionModel(effectiveRequest),
    ),
  };
}

function laneForRunState(runState: string) {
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
