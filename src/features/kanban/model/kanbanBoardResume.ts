import type { BoardResumeLookup, BoardResumePaths } from "../application/boardResumePaths";
import type { KanbanCard } from "./kanbanBoard";
import { deriveKanbanSessionTraceability } from "./kanbanScheduler";

export function boardResumeLookups(
  cards: readonly KanbanCard[],
  liveCockpitSessionIds: number[],
  rpcSessionIdByCockpitId: Readonly<Record<number, string>>,
  sessionPaths: Readonly<Record<string, string | null>>,
): BoardResumeLookup[] {
  return cards.flatMap(({ task }) => {
    const sessionPath = task.kanban?.scheduler?.piSessionPath;
    if (
      !sessionPath ||
      !deriveKanbanSessionTraceability(
        task,
        liveCockpitSessionIds,
        { localSessionPath: sessionPath },
        rpcSessionIdByCockpitId,
        sessionPaths,
      ).resumeAvailable
    ) {
      return [];
    }
    return [
      {
        taskPath: task.path,
        sessionPath,
        lookupKey: JSON.stringify([
          sessionPath,
          liveCockpitSessionIds.map((id) => {
            const rpc = rpcSessionIdByCockpitId[id];
            return [id, rpc, sessionPaths[rpc] ?? null];
          }),
        ]),
      },
    ];
  });
}

export function currentBoardResumePaths(
  lookups: readonly BoardResumeLookup[],
  completed: BoardResumePaths,
): Record<string, string | null> {
  return Object.fromEntries(
    lookups.map(({ taskPath, lookupKey }) => {
      const record = completed[taskPath];
      return [taskPath, record?.lookupKey === lookupKey ? record.path : null];
    }),
  );
}
