import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { CockpitDiffSelection, ReviewComment } from "../../types";
import {
  addComment,
  updateComment,
  deleteComment,
  clearTurnComments,
} from "../../reviewComments";

// ---------------------------------------------------------------------------
// Sessions slice — owns per-terminal-session state previously scattered across
// useCockpitSessionState, useReviewComments, and useTerminalHarness.
//
// The `sessions/ended` reducer is the single place that deletes all per-session
// state — this structurally fixes the audit §7.3 bug class where cleanup was
// fanned out to 4+ manual setters in App.tsx.
// ---------------------------------------------------------------------------

export interface SessionState {
  taskPath: string | null;
  cockpitDiffSelection: CockpitDiffSelection | null;
  liveDiffEnabled: boolean; // default true
  reviewComments: ReviewComment[];
  overallByTurn: Record<string, string>;
  // T056: cockpit content lives here instead of tabs.byId[LIVE_COCKPIT_TAB_ID]
  cockpitContentReady: boolean; // true after first content load — gates cockpit visibility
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
    cockpitContentReady: false,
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
    /** Create a session entry (idempotent). */
    sessionCreated(state, action: PayloadAction<number>) {
      if (!state.byId[action.payload]) {
        state.byId[action.payload] = createEmptySession();
      }
    },

    /** Delete ALL per-session state in one place. Structural fix for audit §7.3. */
    sessionEnded(state, action: PayloadAction<number>) {
      delete state.byId[action.payload];
    },

    /** Remember which task a terminal session is working on. */
    taskRemembered(state, action: PayloadAction<{ sessionId: number; taskPath: string | null }>) {
      const session = ensureSession(state, action.payload.sessionId);
      session.taskPath = action.payload.taskPath;
    },

    /** Set the cockpit diff selection for a session. */
    cockpitDiffSelected(
      state,
      action: PayloadAction<{ sessionId: number; selection: CockpitDiffSelection | null }>,
    ) {
      const session = ensureSession(state, action.payload.sessionId);
      session.cockpitDiffSelection = action.payload.selection;
    },

    /** Toggle live-diff auto-follow for a session. */
    liveDiffToggled(state, action: PayloadAction<number>) {
      const session = ensureSession(state, action.payload);
      session.liveDiffEnabled = !session.liveDiffEnabled;
    },

    /** Add a review comment to a session. */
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

    /** Update an existing review comment. */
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

    /** Delete a review comment. */
    reviewCommentDeleted(
      state,
      action: PayloadAction<{ sessionId: number; id: string }>,
    ) {
      const session = state.byId[action.payload.sessionId];
      if (!session) return;
      session.reviewComments = deleteComment(session.reviewComments, action.payload.id);
    },

    /** Clear all review comments for a specific turn in a session. */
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

    /** Set/clear the overall comment for a turn in a session. */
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

    /** T056 — store loaded cockpit content in the session (virtualized cockpit). */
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
      session.cockpitContentReady = true;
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

/** Log digest: summary of sessions state. */
export const sessionsLogDigest = (state: SessionsState): Record<string, unknown> => ({
  "sessions.count": Object.keys(state.byId).length,
});

// Register digest with the action log middleware.
import { registerSliceLogDigest } from "../middleware/actionLog";
registerSliceLogDigest("sessions", sessionsLogDigest as (state: unknown) => Record<string, unknown>);
