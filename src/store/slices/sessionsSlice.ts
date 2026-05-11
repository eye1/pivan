import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { CockpitDiffSelection, ReviewComment } from "../../types";
import {
  addComment,
  updateComment,
  deleteComment,
  clearTurnComments,
} from "../../lib/reviewComments";

export interface SessionState {
  taskPath: string | null;
  cockpitDiffSelection: CockpitDiffSelection | null;
  liveDiffEnabled: boolean;
  reviewComments: ReviewComment[];
  overallByTurn: Record<string, string>;
  cockpitChecklistPath: string | null;
  cockpitChecklistContent: string;
  cockpitTracePath: string | null;
  cockpitTraceContent: string | null;
}

export interface SessionsState {
  byId: Record<number, SessionState>;
}

function createEmptySession(): SessionState {
  return {
    taskPath: null,
    cockpitDiffSelection: null,
    liveDiffEnabled: true,
    reviewComments: [],
    overallByTurn: {},
    cockpitChecklistPath: null,
    cockpitChecklistContent: "",
    cockpitTracePath: null,
    cockpitTraceContent: null,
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

    sessionEnded(state, action: PayloadAction<number>) {
      delete state.byId[action.payload];
    },

    taskRemembered(state, action: PayloadAction<{ sessionId: number; taskPath: string | null }>) {
      const session = ensureSession(state, action.payload.sessionId);
      session.taskPath = action.payload.taskPath;
    },

    cockpitDiffSelected(
      state,
      action: PayloadAction<{ sessionId: number; selection: CockpitDiffSelection | null }>,
    ) {
      const session = ensureSession(state, action.payload.sessionId);
      session.cockpitDiffSelection = action.payload.selection;
    },

    liveDiffToggled(state, action: PayloadAction<number>) {
      const session = ensureSession(state, action.payload);
      session.liveDiffEnabled = !session.liveDiffEnabled;
    },

    reviewCommentAdded(
      state,
      action: PayloadAction<{
        sessionId: number;
        turnId: string;
        filePath: string | null;
        lineStart: number | null;
        lineEnd: number | null;
        body: string;
      }>,
    ) {
      const session = ensureSession(state, action.payload.sessionId);
      const { sessionId: _, ...params } = action.payload;
      session.reviewComments = addComment(session.reviewComments, params);
    },

    reviewCommentUpdated(
      state,
      action: PayloadAction<{ sessionId: number; id: string; body: string }>,
    ) {
      const session = state.byId[action.payload.sessionId];
      if (!session) return;
      session.reviewComments = updateComment(session.reviewComments, {
        id: action.payload.id,
        body: action.payload.body,
      });
    },

    reviewCommentDeleted(
      state,
      action: PayloadAction<{ sessionId: number; id: string }>,
    ) {
      const session = state.byId[action.payload.sessionId];
      if (!session) return;
      session.reviewComments = deleteComment(session.reviewComments, action.payload.id);
    },

    turnCommentsCleared(
      state,
      action: PayloadAction<{ sessionId: number; turnId: string }>,
    ) {
      const session = state.byId[action.payload.sessionId];
      if (!session) return;
      session.reviewComments = clearTurnComments(
        session.reviewComments,
        action.payload.turnId,
      );
      const turnOverall = session.overallByTurn;
      if (action.payload.turnId in turnOverall) {
        delete turnOverall[action.payload.turnId];
      }
    },

    overallCommentSet(
      state,
      action: PayloadAction<{ sessionId: number; turnId: string; body: string }>,
    ) {
      const session = ensureSession(state, action.payload.sessionId);
      if (action.payload.body) {
        session.overallByTurn[action.payload.turnId] = action.payload.body;
      } else {
        delete session.overallByTurn[action.payload.turnId];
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
      }>,
    ) {
      const session = ensureSession(state, action.payload.sessionId);
      session.cockpitChecklistPath = action.payload.checklistPath;
      session.cockpitChecklistContent = action.payload.checklistContent;
      session.cockpitTracePath = action.payload.tracePath;
      session.cockpitTraceContent = action.payload.traceContent;
    },
  },
});

export const {
  sessionCreated,
  sessionEnded,
  taskRemembered,
  cockpitDiffSelected,
  liveDiffToggled,
  reviewCommentAdded,
  reviewCommentUpdated,
  reviewCommentDeleted,
  turnCommentsCleared,
  overallCommentSet,
  cockpitContentLoaded,
} = sessionsSlice.actions;

export const sessionsLogDigest = (state: SessionsState): Record<string, unknown> => ({
  "sessions.count": Object.keys(state.byId).length,
});

import { registerSliceLogDigest } from "../middleware/actionLog";
registerSliceLogDigest("sessions", sessionsLogDigest as (state: unknown) => Record<string, unknown>);
