import { useEffect, useMemo, useState } from "react";
import { useAppSelector } from "../../../store/hooks";
import { piRpcResolveSessionPath } from "../../../services/piRpc";
import { resolveBoardResumePaths, type BoardResumePaths } from "../application/boardResumePaths";
import type { KanbanCard } from "../model/kanbanBoard";
import { boardResumeLookups, currentBoardResumePaths } from "../model/kanbanBoardResume";
import { selectKanbanSessionPaths } from "../state/kanbanSessionSelectors";

export function useBoardResumePaths(cards: KanbanCard[], liveCockpitSessionIds: number[]) {
  const rpcSessionIdByCockpitId = useAppSelector(
    (state) => state.harness.piRpcSessionIdByCockpitId,
  );
  const sessionPaths = useAppSelector(selectKanbanSessionPaths);
  const [completed, setCompleted] = useState<BoardResumePaths>({});
  const lookups = useMemo(
    () => boardResumeLookups(cards, liveCockpitSessionIds, rpcSessionIdByCockpitId, sessionPaths),
    [cards, liveCockpitSessionIds, rpcSessionIdByCockpitId, sessionPaths],
  );
  useEffect(
    () => resolveBoardResumePaths(lookups, piRpcResolveSessionPath, setCompleted),
    [lookups],
  );
  return useMemo(() => currentBoardResumePaths(lookups, completed), [lookups, completed]);
}
