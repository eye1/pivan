import { useMemo, useState } from "react";
import { createSelector } from "@reduxjs/toolkit";
import { shallowEqual } from "react-redux";
import { useAppSelector } from "../../../store/hooks";
import type { RootState } from "../../../store/store";
import { sessionTreeParents } from "../domain/sessionTree";
import type { PiSessionTabView } from "../domain/shellModel";
import { selectSessionPaths } from "./usePinnedSessions";
import { useSessionRelations } from "./useSessionRelations";

const selectTaskPaths = createSelector(
  [
    (state: RootState) => state.sessions.byId,
    (state: RootState) => state.harness.piRpcSessionContextByCockpitId,
  ],
  (sessions, contexts) => {
    const paths = Object.fromEntries(
      Object.entries(contexts ?? {}).map(([id, context]) => [id, context.taskPath]),
    );
    for (const [id, session] of Object.entries(sessions)) {
      if (session.taskPath != null) paths[id] = session.taskPath;
    }
    return paths;
  },
  { memoizeOptions: { resultEqualityCheck: shallowEqual } },
);

const EMPTY_PARENTS: ReadonlyMap<string, string> = new Map();

export function useSessionTreeParents(tabs: readonly PiSessionTabView[], held: boolean) {
  const root = useAppSelector((state) => state.workspace.summary?.root ?? null);
  const transcripts = useAppSelector(selectSessionPaths);
  const tasks = useAppSelector(selectTaskPaths);
  const relations = useSessionRelations(
    root,
    tabs.map(({ sessionId }) => sessionId),
  );
  const parents = useMemo(
    () =>
      sessionTreeParents(
        tabs.map(({ sessionId, cockpitSessionId }) => ({
          sessionId,
          transcript: transcripts[sessionId] ?? null,
          taskPath: cockpitSessionId === null ? null : tasks[cockpitSessionId],
        })),
        relations,
        root,
      ),
    [tabs, transcripts, tasks, relations, root],
  );
  const [placed, setPlaced] = useState({ root, parents });
  if (!held && (placed.parents !== parents || placed.root !== root)) setPlaced({ root, parents });
  return held ? (placed.root === root ? placed.parents : EMPTY_PARENTS) : parents;
}
