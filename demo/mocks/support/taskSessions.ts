import type { TaskSessionDetails } from "../../../src/shared/kanban";

const demoTurnCounts: Partial<Record<string, { planning?: number; implementation: number }>> = {
  T0141: { planning: 42, implementation: 119 },
  T0138: { implementation: 83 },
};

export function demoTaskSessions(
  task: { id: string; planningCostUsd?: number; costUsd?: number; session?: object },
  model: string,
): TaskSessionDetails {
  const counts = demoTurnCounts[task.id];
  const rows: TaskSessionDetails["rows"] = [];
  if (task.planningCostUsd !== undefined) {
    rows.push({
      kind: "planning",
      model,
      knownCostUsd: task.planningCostUsd,
      incomplete: false,
      turns: counts?.planning ?? null,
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
      turns: counts?.implementation ?? null,
      workingMs: null,
      timeIncomplete: true,
    });
  }
  return { rows, reviewed: "no", extraFixes: false };
}
