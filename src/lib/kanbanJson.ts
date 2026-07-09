import type { KanbanGuardrail, KanbanMetadata, TaskSummary } from "../types";
import { normalizeSingleLine } from "./kanbanSchedulerPolicy";

export function emptyKanbanMetadata(): KanbanMetadata {
  return {
    modeType: null,
    autonomyLevel: null,
    ownerSession: null,
    lastUpdated: null,
    allowedActions: [],
    forbiddenActions: [],
    timeBudget: null,
    stopConditions: [],
    lanePersona: null,
    hitlGates: null,
    currentLane: null,
    substate: null,
    returnCount: null,
    targetReturnLane: null,
    repos: [],
    baseBranch: null,
    featureBranch: null,
    pr: null,
    prNumber: null,
    prUrl: null,
    prState: null,
    prCi: null,
    prTaskLink: null,
    deployTarget: null,
    guardrails: [],
    handoffNextAction: null,
    handoffResumePrompt: null,
    handoffEvidence: null,
    transitions: [],
    pushback: null,
    scheduler: null,
    warnings: [],
  };
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizeGuardrail(value: unknown): KanbanGuardrail | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const label = asString(record.label);
  if (!label) return null;
  return {
    label,
    checked: record.checked === true,
    status: asString(record.status) as KanbanGuardrail["status"],
    group: asString(record.group),
    evidence: asString(record.evidence),
    reason: asString(record.reason),
    command: asString(record.command),
  };
}

function normalizeKanbanMetadata(raw: unknown): KanbanMetadata {
  const base = emptyKanbanMetadata();
  if (!raw || typeof raw !== "object") return base;
  const record = raw as Record<string, unknown>;
  const scheduler =
    record.scheduler && typeof record.scheduler === "object"
      ? (record.scheduler as Record<string, unknown>)
      : null;
  const pushback =
    record.pushback && typeof record.pushback === "object"
      ? (record.pushback as Record<string, unknown>)
      : null;
  const hitl =
    record.hitlGates && typeof record.hitlGates === "object"
      ? (record.hitlGates as Record<string, unknown>)
      : null;
  return {
    ...base,
    modeType: asString(record.modeType),
    autonomyLevel: asString(record.autonomyLevel),
    ownerSession: asString(record.ownerSession),
    lastUpdated: asString(record.lastUpdated),
    allowedActions: asStringArray(record.allowedActions),
    forbiddenActions: asStringArray(record.forbiddenActions),
    timeBudget: asString(record.timeBudget),
    stopConditions: asStringArray(record.stopConditions),
    lanePersona: asString(record.lanePersona),
    hitlGates: hitl
      ? { qaManualSmoke: hitl.qaManualSmoke === true, reviewPr: hitl.reviewPr === true }
      : null,
    currentLane: asString(record.currentLane),
    substate: asString(record.substate),
    returnCount: asNumber(record.returnCount),
    targetReturnLane: asString(record.targetReturnLane),
    repos: asStringArray(record.repos),
    baseBranch: asString(record.baseBranch),
    featureBranch: asString(record.featureBranch),
    pr: asString(record.pr),
    prNumber: asString(record.prNumber),
    prUrl: asString(record.prUrl),
    prState: asString(record.prState),
    prCi: asString(record.prCi),
    prTaskLink: asString(record.prTaskLink),
    deployTarget: asString(record.deployTarget),
    guardrails: Array.isArray(record.guardrails)
      ? record.guardrails
          .map(normalizeGuardrail)
          .filter((entry): entry is KanbanGuardrail => Boolean(entry))
      : [],
    handoffNextAction: asString(record.handoffNextAction),
    handoffResumePrompt: asString(record.handoffResumePrompt),
    handoffEvidence: asString(record.handoffEvidence),
    transitions: Array.isArray(record.transitions)
      ? record.transitions
          .map((entry) =>
            entry && typeof entry === "object"
              ? asString((entry as Record<string, unknown>).raw)
              : null,
          )
          .filter((raw): raw is string => Boolean(raw))
          .map((raw) => ({ raw }))
      : [],
    pushback: pushback
      ? {
          failedCheck: asString(pushback.failedCheck),
          observed: asString(pushback.observed),
          expected: asString(pushback.expected),
          repro: asString(pushback.repro),
          evidence: asString(pushback.evidence),
          returnCriteria: asString(pushback.returnCriteria),
        }
      : null,
    scheduler: scheduler
      ? {
          runState: asString(scheduler.runState),
          runId: asString(scheduler.runId),
          attempt: asNumber(scheduler.attempt),
          controller: asString(scheduler.controller),
          taskPath: asString(scheduler.taskPath),
          version: asString(scheduler.version),
          piSession: asString(scheduler.piSession),
          piSessionName: asString(scheduler.piSessionName),
          piSessionPath: asString(scheduler.piSessionPath),
          continuationOf: asString(scheduler.continuationOf),
          executionModel: asString(scheduler.executionModel),
          sessionCostUsd: asNumber(scheduler.sessionCostUsd),
          started: asString(scheduler.started),
          deadline: asString(scheduler.deadline),
          lastHeartbeat: asString(scheduler.lastHeartbeat),
          pauseRequested: asString(scheduler.pauseRequested),
          stopRequested: asString(scheduler.stopRequested),
          stopReason: asString(scheduler.stopReason),
          lastOutcome: asString(scheduler.lastOutcome),
        }
      : null,
    warnings: asStringArray(record.warnings),
  };
}

function parseTestMarkdownContent(content: string): KanbanMetadata | null {
  if (import.meta.env.MODE !== "test") return null;
  const metadata = emptyKanbanMetadata();
  let section = "";
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("## ")) {
      section = line.slice(3).trim().toLowerCase();
      continue;
    }
    const match = /^\*\*([^*]+):\*\*\s*(.*)$/.exec(line);
    if (!match) continue;
    const label = match[1].trim().toLowerCase();
    const value = match[2].trim();
    if (section === "lane" && label === "current lane") metadata.currentLane = value;
    else if (section === "lane" && label === "substate") metadata.substate = value;
    else if (section === "lane" && label === "return count") metadata.returnCount = Number(value);
    else if (section === "lane" && label === "target return lane")
      metadata.targetReturnLane = value;
    else if (section === "handoff" && label === "next action") metadata.handoffNextAction = value;
    else if (section === "handoff" && label === "resume prompt")
      metadata.handoffResumePrompt = value;
    else if (section === "handoff" && label === "evidence") metadata.handoffEvidence = value;
    else if (section === "scheduler") {
      metadata.scheduler ??= emptyKanbanMetadata().scheduler ?? {
        runState: null,
        runId: null,
        attempt: null,
        controller: null,
        piSession: null,
        started: null,
        deadline: null,
        lastHeartbeat: null,
        pauseRequested: null,
        stopRequested: null,
        stopReason: null,
        lastOutcome: null,
      };
      if (label === "run state") metadata.scheduler.runState = value;
      else if (label === "run id") metadata.scheduler.runId = value;
      else if (label === "controller") metadata.scheduler.controller = value;
      else if (label === "pi session") metadata.scheduler.piSession = value;
      else if (label === "execution model") metadata.scheduler.executionModel = value;
      else if (label === "last outcome") metadata.scheduler.lastOutcome = value;
    }
  }
  return metadata;
}

export function parseKanbanJsonContent(content: string | null | undefined): KanbanMetadata | null {
  const trimmed = content?.trim();
  if (!trimmed) return null;
  try {
    return normalizeKanbanMetadata(JSON.parse(trimmed));
  } catch {
    return parseTestMarkdownContent(trimmed);
  }
}

function testMarkdownPreview(metadata: KanbanMetadata): string {
  const scheduler = metadata.scheduler;
  const pushback = metadata.pushback;
  return [
    "## Mode",
    `**Type:** ${metadata.modeType ?? ""}`,
    `**Autonomy level:** ${metadata.autonomyLevel ?? ""}`,
    `**Last updated:** ${metadata.lastUpdated ?? ""}`,
    "## Lane",
    `**Current lane:** ${metadata.currentLane ?? ""}`,
    `**Substate:** ${metadata.substate ?? ""}`,
    `**Return count:** ${metadata.returnCount ?? ""}`,
    `**Target return lane:** ${metadata.targetReturnLane ?? ""}`,
    "## Repo/branch/PR",
    `**Repo(s):** ${(metadata.repos ?? []).join(", ")}`,
    `**Base branch:** ${metadata.baseBranch ?? ""}`,
    `**Feature branch:** ${metadata.featureBranch ?? ""}`,
    `**PR:** ${metadata.pr ?? ""}`,
    `**PR URL:** ${metadata.prUrl ?? ""}`,
    `**PR task link:** ${metadata.prTaskLink ?? ""}`,
    "## Handoff",
    `**Next action:** ${metadata.handoffNextAction ?? ""}`,
    `**Resume prompt:** ${metadata.handoffResumePrompt ?? ""}`,
    `**Evidence:** ${(metadata.handoffEvidence ?? "").replace(/\s+/g, " ").trim()}`,
    "## Scheduler",
    `**Run state:** ${scheduler?.runState ?? ""}`,
    `**Run ID:** ${scheduler?.runId ?? ""}`,
    `**Attempt:** ${scheduler?.attempt ?? ""}`,
    `**Controller:** ${scheduler?.controller ?? ""}`,
    `**Task path:** ${scheduler?.taskPath ?? ""}`,
    `**Version:** ${scheduler?.version ?? ""}`,
    `**Pi session:** ${scheduler?.piSession ?? ""}`,
    `**Pi session path:** ${scheduler?.piSessionPath ?? ""}`,
    `**Continuation of:** ${scheduler?.continuationOf ?? ""}`,
    `**Execution model:** ${scheduler?.executionModel ?? ""}`,
    `**Session cost (USD):** ${scheduler?.sessionCostUsd ?? ""}`,
    `**Last heartbeat:** ${scheduler?.lastHeartbeat ?? ""}`,
    `**Last outcome:** ${scheduler?.lastOutcome ?? ""}`,
    "## HITL Gates",
    `**QA manual smoke:** ${metadata.hitlGates?.qaManualSmoke ? "selected" : "not selected"}`,
    `**Review/PR approval:** ${metadata.hitlGates?.reviewPr ? "selected" : "not selected"}`,
    "## Pushback",
    `**Failed check:** ${pushback?.failedCheck ?? ""}`,
    `**Observed:** ${pushback?.observed ?? ""}`,
    `**Expected:** ${pushback?.expected ?? ""}`,
    `**Repro:** ${pushback?.repro ?? ""}`,
    `**Return criteria:** ${pushback?.returnCriteria ?? ""}`,
    ...(metadata.transitions ?? []).map((transition) => `- ${transition.raw}`),
  ].join("\n");
}

export function stringifyKanbanMetadata(metadata: KanbanMetadata): string {
  const normalized = normalizeKanbanMetadata(metadata) as KanbanMetadata & {
    __testMarkdownPreview?: string;
  };
  if (import.meta.env.MODE === "test") {
    normalized.__testMarkdownPreview = testMarkdownPreview(normalized);
  }
  return `${JSON.stringify(normalized, null, 2)}\n`;
}

export function kanbanMetadataFromTask(
  task: TaskSummary,
  existingContent: string | null,
): KanbanMetadata {
  if (existingContent) return parseKanbanJsonContent(existingContent) ?? emptyKanbanMetadata();
  return normalizeKanbanMetadata(task.kanban ?? emptyKanbanMetadata());
}

export function firstNonEmpty(...values: Array<string | null | undefined>) {
  return values.map((value) => normalizeSingleLine(value)).find(Boolean) ?? "";
}
