import type { TaskSummary } from "../../types";

/**
 * Canonical task summary factory. Neutral defaults — call sites should override.
 */
export function makeTaskSummary(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return {
    id: "T0001",
    slug: "test-task",
    path: "/ws/epics/E0001-test/T0001-test",
    hasChecklist: true,
    hasTechSpec: false,
    statusText: "🟡 In progress",
    progressText: "50%",
    progressPercent: 50,
    taskCreationState: "finalized",
    createdBy: null,
    createdDate: "2099-01-01",
    completedAt: null,
    terminalAt: null,
    goalText: null,
    whatsLeftText: null,
    notesText: null,
    planGoalText: null,
    planSummaryText: null,
    lock: null,
    kanban: null,
    ...overrides,
  };
}
