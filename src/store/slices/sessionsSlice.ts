import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { EpicBriefArtifact } from "../../shared/taskArtifacts";

export interface SessionState {
  taskPath: string | null;
  cockpitChecklistPath: string | null;
  cockpitChecklistContent: string;
  cockpitTracePath: string | null;
  cockpitTraceContent: string | null;
  cockpitBrief?: EpicBriefArtifact;
  cockpitFrictionPath: string | null;
  cockpitFrictionContent: string | null;
  cockpitPlanPath: string | null;
  cockpitPlanContent: string | null;
  cockpitTechSpecPath: string | null;
  cockpitTechSpecContent: string | null;
  cockpitReviewPath: string | null;
  cockpitReviewContent: string | null;
}

export interface TaskCreationDelivery {
  capable: boolean;
  cockpitSessionId?: number;
  eventId?: string;
  channelDiagnostic?: string;
  origin?: string;
  sequence?: number;
  taskPath?: string;
  pendingEventId?: string;
  attempts?: number;
  status: string;
}

export interface SessionsState {
  byId: Record<number, SessionState>;
  taskCreationByRpcId?: Record<string, TaskCreationDelivery>;
}

function createEmptySession(): SessionState {
  return {
    taskPath: null,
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
    cockpitReviewPath: null,
    cockpitReviewContent: null,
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
    taskCreationDeliveryRecorded(
      state,
      action: PayloadAction<{ rpcSessionId: string; delivery: TaskCreationDelivery }>,
    ) {
      state.taskCreationByRpcId ??= {};
      state.taskCreationByRpcId[action.payload.rpcSessionId] = action.payload.delivery;
    },
    sessionCreated(state, action: PayloadAction<number>) {
      if (!state.byId[action.payload]) {
        state.byId[action.payload] = createEmptySession();
      }
    },

    taskRemembered(state, action: PayloadAction<{ sessionId: number; taskPath: string | null }>) {
      const session = ensureSession(state, action.payload.sessionId);
      session.taskPath = action.payload.taskPath;
      if (session.taskPath) delete session.cockpitBrief;
    },

    sessionCleared(state, action: PayloadAction<number>) {
      state.byId[action.payload] = createEmptySession();
    },

    sessionRemoved(state, action: PayloadAction<number>) {
      delete state.byId[action.payload];
      for (const [rpcId, delivery] of Object.entries(state.taskCreationByRpcId ?? {})) {
        if (delivery.cockpitSessionId === action.payload) delete state.taskCreationByRpcId?.[rpcId];
      }
    },

    epicArtifactSelected(
      state,
      action: PayloadAction<{
        sessionId: number;
        kind: "brief" | "decisions";
        path: string | null;
      }>,
    ) {
      const { sessionId, kind, path } = action.payload;
      const session = ensureSession(state, sessionId);
      if (kind === "brief") {
        if (path) session.cockpitBrief = { path };
        else delete session.cockpitBrief;
      } else if (session.cockpitTracePath !== path) {
        session.cockpitTracePath = path;
        session.cockpitTraceContent = null;
      }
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
        reviewPath?: string | null;
        reviewContent?: string | null;
        brief?: EpicBriefArtifact;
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
      session.cockpitReviewPath = action.payload.reviewPath ?? null;
      session.cockpitReviewContent = action.payload.reviewContent ?? null;
      if (action.payload.brief) session.cockpitBrief = action.payload.brief;
    },
  },
});

export const {
  taskRemembered,
  taskCreationDeliveryRecorded,
  sessionCleared,
  sessionRemoved,
  cockpitContentLoaded,
  epicArtifactSelected,
} = sessionsSlice.actions;

const sessionsLogDigest = (state: SessionsState): Record<string, unknown> => ({
  "sessions.count": Object.keys(state.byId).length,
});

import { registerSliceLogDigest } from "../middleware/actionLog";
registerSliceLogDigest(
  "sessions",
  sessionsLogDigest as (state: unknown) => Record<string, unknown>,
);
