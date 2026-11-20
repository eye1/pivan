import { createSelector } from "@reduxjs/toolkit";
import { shallowEqual } from "react-redux";
import type { RootState } from "../store";
import type { CockpitTurn, EditRecord, SessionActivity } from "../../shared/cockpitFacts";
import { editSourceFromDiffRecordSource } from "../../shared/diffRecords";

export const selectLiveCockpitSessionId = (s: RootState) => s.harness.liveCockpitSessionId;

/** Read-only attribution: never join a stale context using only a reused cockpit number. */
export const selectMaintenanceSessionLabels = createSelector(
  [
    (s: RootState) => s.harness.piRpcSessionIds,
    (s: RootState) => s.harness.piRpcSessionIdByCockpitId,
    (s: RootState) => s.harness.piRpcSessionLabelByCockpitId,
    (s: RootState) => s.harness.piRpcSessionContextByCockpitId,
  ],
  (ids, rpcIds, labels, contexts): Record<string, string> => {
    const result: Record<string, string> = {};
    for (const id of new Set(ids)) {
      const rpc = rpcIds[id];
      if (!rpc || Object.values(rpcIds).filter((value) => value === rpc).length !== 1) continue;
      const context = contexts[id];
      if (context && (context.rpcSessionId !== rpc || context.cockpitSessionId !== id)) continue;
      const task =
        context?.rpcSessionId === rpc && context.cockpitSessionId === id
          ? [context.taskId, context.taskSlug].filter(Boolean).join(" — ")
          : "";
      const label = labels[id]?.trim();
      if (task || label)
        result[rpc] =
          `${task || label}${task && label && !task.includes(label) ? ` · ${label}` : ""} · session ${id}`;
    }
    return result;
  },
);

/** Current connections include idle/no-turn Resume; retained tabs/activity alone are not live. */
export const selectActivePiRpcCockpitSessionIds = createSelector(
  [
    (s: RootState) => s.harness.piRpcSessionIds,
    (s: RootState) => s.harness.piRpcSessionIdByCockpitId,
    (s: RootState) => s.piRpc.sessions,
  ],
  (piRpcSessionIds, rpcIds, sessions): number[] =>
    piRpcSessionIds.filter((sessionId) => sessions[rpcIds[sessionId]]?.isConnected === true),
  // Streamed text replaces the sessions map; keep the array reference while the ordered IDs are equal.
  { memoizeOptions: { resultEqualityCheck: shallowEqual } },
);

export const selectLivePiRpcSessionId = (s: RootState): string | null => {
  const sid = s.harness.liveCockpitSessionId;
  if (sid === null) return null;
  return s.harness.piRpcSessionIdByCockpitId?.[sid] ?? null;
};

const selectCurrentSessionActivity = (s: RootState): SessionActivity | null => {
  const sid = s.harness.liveCockpitSessionId;
  if (sid === null) return null;
  return s.harness.sessionActivity[sid] ?? null;
};

const EMPTY_TURNS: CockpitTurn[] = [];
const EMPTY_DIFF_RECORDS: RootState["diffRecords"]["byId"] = {};

function hydrateEditFromRecord(
  edit: EditRecord,
  byId: RootState["diffRecords"]["byId"],
): EditRecord {
  if (!edit.diffRecordId) return edit;
  const record = byId[edit.diffRecordId];
  if (!record) return edit;
  return {
    ...edit,
    before: record.before,
    after: record.after,
    notice: record.meta?.notice ?? edit.notice,
    source: edit.source ?? editSourceFromDiffRecordSource(record.source),
    toolCallId: edit.toolCallId ?? record.toolCallId,
    toolName: edit.toolName ?? record.toolName,
    hunks: edit.hunks ?? record.hunks,
  };
}

export const selectTurns = createSelector(
  [selectCurrentSessionActivity, (s: RootState) => s.diffRecords?.byId ?? EMPTY_DIFF_RECORDS],
  (activity, byId): CockpitTurn[] => {
    const turns = activity?.turns ?? EMPTY_TURNS;
    if (turns.length === 0) return turns;

    let changed = false;
    const hydratedTurns = turns.map((turn) => {
      let turnChanged = false;
      const files = Object.fromEntries(
        Object.entries(turn.files).map(([path, file]) => {
          const edits = file.edits.map((edit) => {
            const hydrated = hydrateEditFromRecord(edit, byId);
            if (hydrated !== edit) turnChanged = true;
            return hydrated;
          });
          return [path, turnChanged ? { ...file, edits } : file];
        }),
      );
      if (!turnChanged) return turn;
      changed = true;
      return { ...turn, files };
    });

    return changed ? hydratedTurns : turns;
  },
);
