import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type {
  AgentStatus,
  BridgeDiffPayload,
  SessionActivity,
  TerminalSessionInfo,
} from "../../types";
import { applySessionActivityEvent } from "../../harness/activity";
import { sessionsSlice } from "./sessionsSlice";

// Harness slice — owns agent activity state, session statuses, and the
// active/live terminal session IDs. After T063.4, also owns the terminal
// session list.

type SessionActivityBySession = Record<number, SessionActivity>;

/** @public */
export interface HarnessState {
  sessionStatuses: Record<number, AgentStatus>;
  sessionActivity: SessionActivityBySession;
  activeTerminalSessionId: number | null;
  liveTerminalSessionId: number | null;
  sessionsList: TerminalSessionInfo[];
  /** Timestamp of the last task-activated harness event (domain fact for UI reactions). */
  lastTaskActivatedAt: number | null;
}

const initialState: HarnessState = {
  sessionStatuses: {},
  sessionActivity: {},
  activeTerminalSessionId: null,
  liveTerminalSessionId: null,
  sessionsList: [],
  lastTaskActivatedAt: null,
};

export const harnessSlice = createSlice({
  name: "harness",
  initialState,
  reducers: {
    agentBusy(
      state,
      action: PayloadAction<{ sessionId: number; now: number; note?: string | null }>,
    ) {
      const { sessionId, now, note } = action.payload;
      state.sessionStatuses[sessionId] = "busy";
      state.sessionActivity = applySessionActivityEvent(state.sessionActivity, sessionId, {
        type: "agent-busy",
        now,
        note,
      });
    },

    agentIdle(state, action: PayloadAction<{ sessionId: number; now: number }>) {
      const { sessionId, now } = action.payload;
      state.sessionStatuses[sessionId] = "idle";
      state.sessionActivity = applySessionActivityEvent(state.sessionActivity, sessionId, {
        type: "agent-idle",
        now,
      });
    },

    agentAwaitingInput(state, action: PayloadAction<{ sessionId: number }>) {
      const { sessionId } = action.payload;
      state.sessionStatuses[sessionId] = "awaiting-input";
      state.sessionActivity = applySessionActivityEvent(state.sessionActivity, sessionId, {
        type: "agent-awaiting-input",
      });
    },

    fileEditing(state, action: PayloadAction<{ sessionId: number; path: string | null }>) {
      const { sessionId, path } = action.payload;
      state.sessionActivity = applySessionActivityEvent(state.sessionActivity, sessionId, {
        type: "file-editing",
        path,
      });
    },

    fileEdited(
      state,
      action: PayloadAction<{
        sessionId: number;
        filePaths: string[];
        now: number;
        diffPayload?: BridgeDiffPayload;
      }>,
    ) {
      const { sessionId, filePaths, now, diffPayload } = action.payload;
      state.sessionActivity = applySessionActivityEvent(state.sessionActivity, sessionId, {
        type: "file-edited",
        filePaths,
        now,
        diffPayload,
      });
    },

    taskActivated(state, action: PayloadAction<{ sessionId: number; now?: number }>) {
      const { sessionId, now } = action.payload;
      state.lastTaskActivatedAt = now ?? Date.now();
      state.sessionActivity = applySessionActivityEvent(state.sessionActivity, sessionId, {
        type: "task-activated",
      });
    },

    harnessSessionEnded(state, action: PayloadAction<{ sessionId: number }>) {
      const { sessionId } = action.payload;
      delete state.sessionStatuses[sessionId];
      state.sessionActivity = applySessionActivityEvent(state.sessionActivity, sessionId, {
        type: "session-ended",
      });
    },

    activeSessionChanged(state, action: PayloadAction<number | null>) {
      state.activeTerminalSessionId = action.payload;
    },

    liveSessionChanged(state, action: PayloadAction<number | null>) {
      state.liveTerminalSessionId = action.payload;
    },

    // Terminal session lifecycle — added in T063.4
    terminalSessionCreated(state, action: PayloadAction<TerminalSessionInfo>) {
      state.sessionsList.push(action.payload);
      state.activeTerminalSessionId = action.payload.id;
      state.liveTerminalSessionId = action.payload.id;
    },
    terminalSessionClosed(state, action: PayloadAction<number>) {
      const sid = action.payload;
      state.sessionsList = state.sessionsList.filter((s) => s.id !== sid);
      if (state.activeTerminalSessionId === sid) {
        state.activeTerminalSessionId =
          state.sessionsList[state.sessionsList.length - 1]?.id ?? null;
      }
      if (state.liveTerminalSessionId === sid) {
        state.liveTerminalSessionId = state.sessionsList[state.sessionsList.length - 1]?.id ?? null;
      }
    },
  },
  extraReducers: (builder) => {
    // Cross-slice cleanup: when sessionsSlice removes a session, clean up
    // the corresponding harness status and activity entries.
    builder.addCase(sessionsSlice.actions.sessionEnded, (state, action) => {
      const sid = action.payload;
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
  harnessSessionEnded,
  activeSessionChanged,
  liveSessionChanged: userLiveSessionChanged,
  terminalSessionCreated,
  terminalSessionClosed,
} = harnessSlice.actions;

/** Log digest: what changed in harness state after an action. */
const harnessLogDigest = (state: HarnessState): Record<string, unknown> => ({
  "harness.activeSessions": Object.keys(state.sessionStatuses).length,
  "harness.liveSessionId": state.liveTerminalSessionId,
  "harness.activitySessions": Object.keys(state.sessionActivity).length,
});

// Register digest with the action log middleware so harness state appears in log entries.
import { registerSliceLogDigest } from "../middleware/actionLog";
registerSliceLogDigest("harness", harnessLogDigest as (state: unknown) => Record<string, unknown>);
