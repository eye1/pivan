import { createContext, useMemo } from "react";
import { useAppSelector } from "../../../store/hooks";
import type { RootState } from "../../../store/store";
import {
  findTaskKanban,
  recordedHandoffChangeSizes,
  type HandoffChangeSize,
} from "../domain/handoffChangeSizes";

export const HandoffChangeSizesContext = createContext<readonly HandoffChangeSize[]>([]);

export function useTaskHandoffChangeSizes(cockpitSessionId: number | null | undefined) {
  const kanban = useAppSelector((s: RootState) => {
    const taskPath =
      cockpitSessionId == null
        ? null
        : (s.sessions.byId[cockpitSessionId]?.taskPath ??
          s.harness.piRpcSessionContextByCockpitId?.[cockpitSessionId]?.taskPath ??
          null);
    return findTaskKanban(s.workspace.summary, taskPath);
  });
  return useMemo(() => recordedHandoffChangeSizes(kanban), [kanban]);
}
