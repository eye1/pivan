import type { KanbanGuardrail, KanbanMetadata } from "../../types";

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
    modeType: "Dispatcher-managed",
    autonomyLevel: "A3",
    ownerSession: null,
    lastUpdated: "2026-06-20 09:00",
    currentLane: "Coding",
    substate: "Running",
    returnCount: 0,
    targetReturnLane: null,
    repos: ["repohub-gui"],
    baseBranch: "origin/main",
    featureBranch: "e0007-test",
    pr: null,
    deployTarget: "none",
    guardrails: [],
    handoffNextAction: null,
    handoffResumePrompt: null,
    handoffEvidence: null,
    transitions: [],
    pushback: null,
    scheduler: null,
    warnings: [],
    ...overrides,
  };
}
