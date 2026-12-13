import { parseChangeSize, type ChangeSize } from "../../../shared/changeSize";
import type { KanbanMetadata } from "../../../shared/kanban";

export type HandoffChangeSize = { number: number; size: ChangeSize };

type KanbanRecords = Pick<KanbanMetadata, "repositories">;

export function findTaskKanban(
  summary: {
    epics: Array<{ tasks: Array<{ path: string; kanban?: KanbanRecords | null }> }>;
  } | null,
  taskPath: string | null,
): KanbanRecords | null {
  if (!summary || !taskPath) return null;
  for (const epic of summary.epics)
    for (const task of epic.tasks) if (task.path === taskPath) return task.kanban ?? null;
  return null;
}

export function recordedHandoffChangeSizes(
  kanban: KanbanRecords | null | undefined,
): HandoffChangeSize[] {
  const result: HandoffChangeSize[] = [];
  for (const repository of kanban?.repositories ?? [])
    for (const pr of repository.pullRequests) {
      if ((pr.state ?? "").toUpperCase() !== "MERGED" || pr.number === null) continue;
      const size = parseChangeSize(pr.changeSize);
      if (size) result.push({ number: pr.number, size });
    }
  return result;
}
