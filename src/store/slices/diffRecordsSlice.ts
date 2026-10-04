import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { DiffRecord } from "../../shared/cockpitFacts";

interface DiffRecordsState {
  byId: Record<string, DiffRecord>;
  order: string[];
  bySessionId: Record<number, string[]>;
  byPath: Record<string, string[]>;
}

const DIFF_RECORD_SESSION_CAP = 1000;

const initialState: DiffRecordsState = {
  byId: {},
  order: [],
  bySessionId: {},
  byPath: {},
};

function addUnique(list: string[] | undefined, id: string): string[] {
  if (!list) return [id];
  return list.includes(id) ? list : [...list, id];
}

function removeId(list: string[] | undefined, id: string): string[] | undefined {
  if (!list) return undefined;
  const next = list.filter((candidate) => candidate !== id);
  return next.length > 0 ? next : undefined;
}

function unindexRecord(state: DiffRecordsState, record: DiffRecord): void {
  if (record.sessionId !== undefined) {
    const next = removeId(state.bySessionId[record.sessionId], record.id);
    if (next) state.bySessionId[record.sessionId] = next;
    else delete state.bySessionId[record.sessionId];
  }

  const pathNext = removeId(state.byPath[record.path], record.id);
  if (pathNext) state.byPath[record.path] = pathNext;
  else delete state.byPath[record.path];
}

function indexRecord(state: DiffRecordsState, record: DiffRecord): void {
  if (record.sessionId !== undefined) {
    state.bySessionId[record.sessionId] = addUnique(state.bySessionId[record.sessionId], record.id);
  }
  state.byPath[record.path] = addUnique(state.byPath[record.path], record.id);
}

function removeRecordById(state: DiffRecordsState, id: string): void {
  const record = state.byId[id];
  if (!record) return;
  unindexRecord(state, record);
  delete state.byId[id];
  state.order = state.order.filter((candidate) => candidate !== id);
}

function trimSessionDiffRecords(state: DiffRecordsState, sessionId: number): void {
  const ids = state.bySessionId[sessionId] ?? [];
  const extraCount = ids.length - DIFF_RECORD_SESSION_CAP;
  if (extraCount <= 0) return;
  for (const id of ids.slice(0, extraCount)) {
    removeRecordById(state, id);
  }
}

function upsertOne(state: DiffRecordsState, record: DiffRecord): void {
  const existing = state.byId[record.id];
  if (existing) {
    unindexRecord(state, existing);
  } else {
    state.order.push(record.id);
  }
  state.byId[record.id] = record;
  indexRecord(state, record);
  if (record.sessionId !== undefined) trimSessionDiffRecords(state, record.sessionId);
}

export const diffRecordsSlice = createSlice({
  name: "diffRecords",
  initialState,
  reducers: {
    diffRecordUpserted(state, action: PayloadAction<DiffRecord>) {
      upsertOne(state, action.payload);
    },

    diffRecordsUpserted(state, action: PayloadAction<DiffRecord[]>) {
      for (const record of action.payload) {
        upsertOne(state, record);
      }
    },

    diffRecordRemoved(state, action: PayloadAction<string>) {
      removeRecordById(state, action.payload);
    },

    diffRecordsClearedForSession(state, action: PayloadAction<number>) {
      const ids = state.bySessionId[action.payload] ?? [];
      for (const id of ids) {
        const record = state.byId[id];
        if (!record) continue;
        unindexRecord(state, record);
        delete state.byId[id];
      }
      state.order = state.order.filter((id) => state.byId[id]);
    },

    diffRecordsCleared(state) {
      state.byId = {};
      state.order = [];
      state.bySessionId = {};
      state.byPath = {};
    },
  },
});

export const { diffRecordUpserted, diffRecordsUpserted, diffRecordsClearedForSession } =
  diffRecordsSlice.actions;

const diffRecordsLogDigest = (state: DiffRecordsState): Record<string, unknown> => ({
  "diffRecords.count": state.order.length,
  "diffRecords.sessionCount": Object.keys(state.bySessionId).length,
});

import { registerSliceLogDigest } from "../middleware/actionLog";
registerSliceLogDigest(
  "diffRecords",
  diffRecordsLogDigest as (state: unknown) => Record<string, unknown>,
);
