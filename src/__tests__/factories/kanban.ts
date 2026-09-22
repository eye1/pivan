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

/**
 * Canonical Kanban metadata fixture. Keep task-specific intent visible by
 * overriding lane/substate/PR fields at the call site.
 */
export function makeKanbanMetadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return {
    schemaVersion: 1,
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
