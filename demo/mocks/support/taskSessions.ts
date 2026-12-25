import type { TaskSessionDetails } from "../../../src/shared/kanban";

export function demoTaskSessions(
  task: { planningCostUsd?: number; costUsd?: number; session?: object },
  model: string,
): TaskSessionDetails {
  const rows: TaskSessionDetails["rows"] = [];
  if (task.planningCostUsd !== undefined) {
    rows.push({
      kind: "planning",
      model,
      knownCostUsd: task.planningCostUsd,
      incomplete: false,
      workingMs: null,
      timeIncomplete: true,
    });
  }
  if (task.session || task.costUsd !== undefined) {
    rows.push({
      kind: "implementation",
      model,
      knownCostUsd: task.costUsd ?? null,
      incomplete: task.costUsd === undefined,
      workingMs: null,
      timeIncomplete: true,
    });
  }
  return { rows, reviewed: "no", extraFixes: false };
}
