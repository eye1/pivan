import { createSelector } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { CockpitTurn, EditRecord, SessionActivity } from "../../types";
import { editSourceFromDiffRecordSource } from "../../lib/diffRecords";

export const selectLiveCockpitSessionId = (s: RootState) => s.harness.liveCockpitSessionId;

export const selectActivePiRpcCockpitSessionIds = createSelector(
  [(s: RootState) => s.harness.piRpcSessionIds, (s: RootState) => s.harness.sessionStatuses],
  (piRpcSessionIds, sessionStatuses): number[] =>
    piRpcSessionIds.filter((sessionId) =>
      Object.prototype.hasOwnProperty.call(sessionStatuses, sessionId),
    ),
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

export const selectEditingNowPath = (s: RootState): string | null =>
  selectCurrentSessionActivity(s)?.editingNowPath ?? null;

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
