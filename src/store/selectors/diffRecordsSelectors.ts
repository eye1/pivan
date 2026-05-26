import { createSelector } from "@reduxjs/toolkit";
import type {
  CockpitDiffRecordProjection,
  CompactDiffRecordPreview,
  DiffRecord,
  DiffRecordId,
  DiffTimelineEntry,
} from "../../types";
import type { RootState } from "../store";

export const selectDiffRecordsState = (state: RootState) => state.diffRecords;

const selectDiffRecordsById = (state: RootState) => state.diffRecords.byId;
const selectDiffRecordOrder = (state: RootState) => state.diffRecords.order;
const selectDiffRecordsBySessionId = (state: RootState) => state.diffRecords.bySessionId;

function countLines(value: string): number {
  return value.length === 0 ? 0 : value.split("\n").length;
}

function compareNewestFirst(left: DiffRecord, right: DiffRecord): number {
  return right.createdTs - left.createdTs || right.id.localeCompare(left.id);
}

function compactPreview(record: DiffRecord): CompactDiffRecordPreview {
  return {
    id: record.id,
    path: record.path,
    source: record.source,
    createdTs: record.createdTs,
    beforeLineCount: countLines(record.before),
    afterLineCount: countLines(record.after),
    beforeCharCount: record.before.length,
    afterCharCount: record.after.length,
    hunkCount: record.hunks?.length ?? 0,
  };
}

function timelineEntry(record: DiffRecord): DiffTimelineEntry {
  return {
    id: record.id,
    path: record.path,
    source: record.source,
    createdTs: record.createdTs,
    turnId: record.turnId ?? null,
    toolCallId: record.toolCallId ?? null,
    toolName: record.toolName ?? null,
  };
}

function cockpitProjection(record: DiffRecord): CockpitDiffRecordProjection | null {
  if (!record.turnId) return null;
  return {
    turnId: record.turnId,
    path: record.path,
    diffRecordId: record.id,
    ts: record.createdTs,
    source: record.source,
    toolCallId: record.toolCallId ?? null,
    toolName: record.toolName ?? null,
  };
}

export const selectAllDiffRecords = createSelector(
  [selectDiffRecordsById, selectDiffRecordOrder],
  (byId, order): DiffRecord[] => order.map((id) => byId[id]).filter(Boolean),
);

export function selectDiffRecordById(state: RootState, id: DiffRecordId | null): DiffRecord | null {
  if (!id) return null;
  return state.diffRecords.byId[id] ?? null;
}

export function selectDiffRecordsByIds(state: RootState, ids: DiffRecordId[]): DiffRecord[] {
  return ids.map((id) => state.diffRecords.byId[id]).filter(Boolean);
}

export const selectCompactDiffRecordPreviews = createSelector(
  [selectAllDiffRecords],
  (records): CompactDiffRecordPreview[] => records.map(compactPreview),
);

export function selectDiffRecordsForSessionId(state: RootState, sessionId: number): DiffRecord[] {
  const ids = state.diffRecords.bySessionId[sessionId] ?? [];
  return selectDiffRecordsByIds(state, ids).sort(compareNewestFirst);
}

export const selectDiffTimelineForLiveSession = createSelector(
  [
    (state: RootState) => state.harness.liveCockpitSessionId,
    selectDiffRecordsById,
    selectDiffRecordsBySessionId,
  ],
  (liveSessionId, byId, bySessionId): DiffTimelineEntry[] => {
    if (liveSessionId === null) return [];
    return (bySessionId[liveSessionId] ?? [])
      .map((id) => byId[id])
      .filter(Boolean)
      .sort(compareNewestFirst)
      .map(timelineEntry);
  },
);

export const selectCockpitDiffRecordProjectionsForLiveSession = createSelector(
  [
    (state: RootState) => state.harness.liveCockpitSessionId,
    selectDiffRecordsById,
    selectDiffRecordsBySessionId,
  ],
  (liveSessionId, byId, bySessionId): CockpitDiffRecordProjection[] => {
    if (liveSessionId === null) return [];
    return (bySessionId[liveSessionId] ?? [])
      .map((id) => byId[id])
      .filter(Boolean)
      .sort(compareNewestFirst)
      .map(cockpitProjection)
      .filter((projection): projection is CockpitDiffRecordProjection => projection !== null);
  },
);
