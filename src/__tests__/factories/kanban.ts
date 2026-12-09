import type { KanbanGuardrail, KanbanMetadata } from "../../shared/kanban";

export function makeKanbanGuardrail(overrides: Partial<KanbanGuardrail> = {}): KanbanGuardrail {
  return {
    label: "Tests passed",
    checked: true,
    status: null,
    group: null,
    evidence: null,
    reason: null,
    command: null,
    ...overrides,
  };
}

export function makeKanbanScheduler(
  overrides: Partial<NonNullable<KanbanMetadata["scheduler"]>> = {},
): NonNullable<KanbanMetadata["scheduler"]> {
  return {
    runState: "running",
    runId: "saved-run",
    attempt: 1,
    controller: "fixture",
    taskPath: "/fixture/task",
    version: null,
    piSession: null,
    piSessionName: null,
    piSessionPath: null,
    continuationOf: null,
    executionModel: null,
    sessionCostUsd: null,
    started: null,
    lastHeartbeat: null,
    pauseRequested: null,
    stopRequested: null,
    stopReason: null,
    lastOutcome: null,
    ...overrides,
  };
}

export function makeKanbanMetadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return {
    schemaVersion: 1,
    classification: { workType: "test", area: "kanban" },
    modeType: "Dispatcher-managed",
    autonomyLevel: "A3",
    ownerSession: null,
    lastUpdated: "2026-06-20T09:00:00Z",
    allowedActions: [],
    forbiddenActions: [],
    timeBudget: null,
    stopConditions: [],
    lanePersona: null,
    hitlGates: null,
    currentLane: "Coding",
    substate: "Running",
    returnCount: 0,
    targetReturnLane: null,
    repositories: [
      {
        name: "repohub-gui",
        baseBranch: "origin/main",
        featureBranch: "e0007-test",
        deployTarget: null,
        pullRequests: [],
      },
    ],
    guardrails: [],
    handoffNextAction: null,
    handoffResumePrompt: null,
    handoffEvidence: null,
    transitions: [],
    pushback: null,
    scheduler: null,
    warnings: [],
    historicalExecutionEvidence: [],
    ...overrides,
  };
}
