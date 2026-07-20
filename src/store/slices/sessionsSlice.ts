import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { CockpitDiffSelection } from "../../types";

export interface SessionState {
  taskPath: string | null;
  cockpitDiffSelection: CockpitDiffSelection | null;
  cockpitFollowLatest: boolean;
  cockpitChecklistPath: string | null;
  cockpitChecklistContent: string;
  cockpitTracePath: string | null;
  cockpitTraceContent: string | null;
  cockpitFrictionPath: string | null;
  cockpitFrictionContent: string | null;
  cockpitPlanPath: string | null;
  cockpitPlanContent: string | null;
  cockpitTechSpecPath: string | null;
  cockpitTechSpecContent: string | null;
}

export interface SessionsState {
  byId: Record<number, SessionState>;
}

function createEmptySession(): SessionState {
  return {
    taskPath: null,
    cockpitDiffSelection: null,
    cockpitFollowLatest: true,
    cockpitChecklistPath: null,
    cockpitChecklistContent: "",
    cockpitTracePath: null,
    cockpitTraceContent: null,
    cockpitFrictionPath: null,
    cockpitFrictionContent: null,
    cockpitPlanPath: null,
    cockpitPlanContent: null,
    cockpitTechSpecPath: null,
    cockpitTechSpecContent: null,
  };
}

function ensureSession(state: SessionsState, sessionId: number): SessionState {
  if (!state.byId[sessionId]) {
    state.byId[sessionId] = createEmptySession();
  }
  return state.byId[sessionId];
}

export const sessionsSlice = createSlice({
  name: "sessions",
  initialState: { byId: {} } as SessionsState,
  reducers: {
    sessionCreated(state, action: PayloadAction<number>) {
      if (!state.byId[action.payload]) {
        state.byId[action.payload] = createEmptySession();
      }
    },

    taskRemembered(state, action: PayloadAction<{ sessionId: number; taskPath: string | null }>) {
      const session = ensureSession(state, action.payload.sessionId);
      session.taskPath = action.payload.taskPath;
    },

    sessionCleared(state, action: PayloadAction<number>) {
      state.byId[action.payload] = createEmptySession();
    },

    sessionRemoved(state, action: PayloadAction<number>) {
      delete state.byId[action.payload];
    },

    cockpitDiffSelected(
      state,
      action: PayloadAction<{
        sessionId: number;
        selection: CockpitDiffSelection | null;
        source?: "auto" | "user";
      }>,
    ) {
      const session = ensureSession(state, action.payload.sessionId);
      session.cockpitDiffSelection = action.payload.selection;
      if (action.payload.source === "user" && action.payload.selection) {
        session.cockpitFollowLatest = false;
      }
    },

    cockpitFollowLatestSet(state, action: PayloadAction<{ sessionId: number; enabled: boolean }>) {
      const session = ensureSession(state, action.payload.sessionId);
      session.cockpitFollowLatest = action.payload.enabled;
    },

    cockpitContentLoaded(
      state,
      action: PayloadAction<{
        sessionId: number;
        checklistPath: string | null;
        checklistContent: string;
        tracePath: string | null;
        traceContent: string | null;
        frictionPath: string | null;
        frictionContent: string | null;
        planPath: string | null;
        planContent: string | null;
        techSpecPath?: string | null;
        techSpecContent?: string | null;
      }>,
    ) {
      const session = ensureSession(state, action.payload.sessionId);
      session.cockpitChecklistPath = action.payload.checklistPath;
      session.cockpitChecklistContent = action.payload.checklistContent;
      session.cockpitTracePath = action.payload.tracePath;
      session.cockpitTraceContent = action.payload.traceContent;
      session.cockpitFrictionPath = action.payload.frictionPath;
      session.cockpitFrictionContent = action.payload.frictionContent;
      session.cockpitPlanPath = action.payload.planPath;
      session.cockpitPlanContent = action.payload.planContent;
      session.cockpitTechSpecPath = action.payload.techSpecPath ?? null;
      session.cockpitTechSpecContent = action.payload.techSpecContent ?? null;
    },
  },
});

export const {
  taskRemembered,
  sessionCleared,
  sessionRemoved,
  cockpitDiffSelected,
  cockpitFollowLatestSet,
  cockpitContentLoaded,
} = sessionsSlice.actions;

const sessionsLogDigest = (state: SessionsState): Record<string, unknown> => ({
  "sessions.count": Object.keys(state.byId).length,
});

import { registerSliceLogDigest } from "../middleware/actionLog";
registerSliceLogDigest(
  "sessions",
  sessionsLogDigest as (state: unknown) => Record<string, unknown>,
);
