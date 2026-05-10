import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { AgentStatus, BridgeDiffPayload, SessionActivity, CockpitTurn } from "../../types";

// ---------------------------------------------------------------------------
// Harness slice — owns agent activity state, session statuses, and the
// active/live terminal session IDs (until sessionsSlice takes the session IDs
// in Phase 3).
// ---------------------------------------------------------------------------

const EDIT_HISTORY_CAP = 20;

export type SessionActivityBySession = Record<number, SessionActivity>;

export interface HarnessState {
  sessionStatuses: Record<number, AgentStatus>;
  sessionActivity: SessionActivityBySession;
  activeTerminalSessionId: number | null;
  liveTerminalSessionId: number | null;
}

const initialState: HarnessState = {
  sessionStatuses: {},
  sessionActivity: {},
  activeTerminalSessionId: null,
  liveTerminalSessionId: null,
};

// ---- Pure helpers (lifted from harness/activity.ts) ----

function createEmptySessionActivity(): SessionActivity {
  return {
    editingNowPath: null,
    currentTurnId: null,
    turns: [],
  };
}

function createTurn(sessionId: number, now: number, promptPreview: string | null): CockpitTurn {
  return {
    turnId: `turn-${sessionId}-${now}`,
    guiTerminalSessionId: sessionId,
    startedTs: now,
    endedTs: null,
    status: "in_progress",
    promptPreview,
    files: {},
  };
}

function ensureCurrentTurn(activity: SessionActivity, sessionId: number, now: number): SessionActivity {
  if (activity.currentTurnId) return activity;
  const fallbackTurn = createTurn(sessionId, now, null);
  return {
    ...activity,
    currentTurnId: fallbackTurn.turnId,
    turns: [fallbackTurn, ...activity.turns],
  };
}

function appendEditToTurnFile(
  turnFile: CockpitTurn["files"][string] | undefined,
  path: string,
  now: number,
  diffPayload?: BridgeDiffPayload,
): CockpitTurn["files"][string] {
  const nextEdit = diffPayload ? [{ ts: now, before: diffPayload.before, after: diffPayload.after }] : [];
  const previousEdits = turnFile?.edits ?? [];
  return {
    path,
    firstEditTs: turnFile?.firstEditTs ?? now,
    lastEditTs: now,
    edits: [...previousEdits, ...nextEdit].slice(-EDIT_HISTORY_CAP),
  };
}

export const harnessSlice = createSlice({
  name: "harness",
  initialState,
  reducers: {
    agentBusy(state, action: PayloadAction<{ sessionId: number; now: number; note?: string | null }>) {
      const { sessionId, now, note } = action.payload;
      const activity = state.sessionActivity[sessionId] ?? createEmptySessionActivity();
      const nextTurn = createTurn(sessionId, now, note?.trim() ? note : null);
      state.sessionStatuses[sessionId] = "busy";
      state.sessionActivity[sessionId] = {
        editingNowPath: activity.editingNowPath,
        currentTurnId: nextTurn.turnId,
        turns: [nextTurn, ...activity.turns],
      };
    },

    agentIdle(state, action: PayloadAction<{ sessionId: number; now: number }>) {
      const { sessionId, now } = action.payload;
      const activity = state.sessionActivity[sessionId] ?? createEmptySessionActivity();
      state.sessionStatuses[sessionId] = "idle";
      state.sessionActivity[sessionId] = {
        ...activity,
        editingNowPath: null,
        currentTurnId: null,
        turns: activity.turns.map((turn) =>
          turn.turnId === activity.currentTurnId
            ? { ...turn, endedTs: now, status: "complete" as const }
            : turn,
        ),
      };
    },

    agentAwaitingInput(state, action: PayloadAction<{ sessionId: number }>) {
      const { sessionId } = action.payload;
      state.sessionStatuses[sessionId] = "awaiting-input";
      // Ensure session activity entry exists for status display
      if (!state.sessionActivity[sessionId]) {
        state.sessionActivity[sessionId] = createEmptySessionActivity();
      }
    },

    fileEditing(state, action: PayloadAction<{ sessionId: number; path: string | null }>) {
      const { sessionId, path } = action.payload;
      const activity = state.sessionActivity[sessionId] ?? createEmptySessionActivity();
      state.sessionActivity[sessionId] = { ...activity, editingNowPath: path };
    },

    fileEdited(state, action: PayloadAction<{ sessionId: number; filePaths: string[]; now: number; diffPayload?: BridgeDiffPayload }>) {
      const { sessionId, filePaths, now, diffPayload } = action.payload;
      let activity = state.sessionActivity[sessionId] ?? createEmptySessionActivity();
      activity = ensureCurrentTurn(activity, sessionId, now);
      const turnId = activity.currentTurnId;
      if (!turnId) {
        state.sessionActivity[sessionId] = activity;
        return;
      }
      state.sessionActivity[sessionId] = {
        ...activity,
        editingNowPath: filePaths.includes(activity.editingNowPath ?? "") ? null : activity.editingNowPath,
        turns: activity.turns.map((turn) => {
          if (turn.turnId !== turnId) return turn;
          const nextFiles = { ...turn.files };
          for (const path of filePaths) {
            nextFiles[path] = appendEditToTurnFile(
              nextFiles[path],
              path,
              now,
              diffPayload && filePaths.length === 1 ? diffPayload : undefined,
            );
          }
          return { ...turn, files: nextFiles };
        }),
      };
    },

    taskActivated(state, action: PayloadAction<{ sessionId: number }>) {
      const { sessionId } = action.payload;
      state.sessionActivity[sessionId] = createEmptySessionActivity();
    },

    sessionEnded(state, action: PayloadAction<{ sessionId: number }>) {
      const { sessionId } = action.payload;
      delete state.sessionStatuses[sessionId];
      delete state.sessionActivity[sessionId];
    },

    activeSessionChanged(state, action: PayloadAction<number | null>) {
      state.activeTerminalSessionId = action.payload;
    },

    liveSessionChanged(state, action: PayloadAction<number | null>) {
      state.liveTerminalSessionId = action.payload;
    },
  },
  extraReducers: (builder) => {
    // Cross-slice cleanup: when sessionsSlice removes a session, clean up
    // the corresponding harness status and activity entries.
    builder.addCase("sessions/sessionEnded", (state, action) => {
      const sid = (action as unknown as { payload: number }).payload;
      delete state.sessionStatuses[sid];
      delete state.sessionActivity[sid];
    });
  },
});

export const {
  agentBusy,
  agentIdle,
  agentAwaitingInput,
  fileEditing,
  fileEdited,
  taskActivated,
  sessionEnded,
  activeSessionChanged,
  liveSessionChanged,
} = harnessSlice.actions;

/** Log digest: what changed in harness state after an action. */
export const harnessLogDigest = (state: HarnessState): Record<string, unknown> => ({
  "harness.activeSessions": Object.keys(state.sessionStatuses).length,
  "harness.liveSessionId": state.liveTerminalSessionId,
  "harness.activitySessions": Object.keys(state.sessionActivity).length,
});

// Register digest with the action log middleware so harness state appears in log entries.
import { registerSliceLogDigest } from "../middleware/actionLog";
registerSliceLogDigest("harness", harnessLogDigest as (state: unknown) => Record<string, unknown>);
