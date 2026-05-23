import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { AgentStatus, BridgeDiffPayload, SessionActivity } from "../../types";
import { applySessionActivityEvent } from "../../harness/activity";

// Harness slice — owns agent activity state, session statuses, and the
// active/live terminal session IDs. After T063.4, also owns the terminal
// session list.

type SessionActivityBySession = Record<number, SessionActivity>;

/** @public */
export interface HarnessState {
  sessionStatuses: Record<number, AgentStatus>;
  sessionActivity: SessionActivityBySession;
  liveTerminalSessionId: number | null;
  /** Numeric cockpit session IDs assigned to native Pi RPC tabs. */
  piRpcSessionIds: number[];
  /** Pi RPC UUID keyed by numeric cockpit session ID. */
  piRpcSessionIdByBridgeId: Record<number, string>;
  /** Timestamp of the last task activation event (domain fact for UI reactions). */
  lastTaskActivatedAt: number | null;
}

const initialState: HarnessState = {
  sessionStatuses: {},
  sessionActivity: {},
  liveTerminalSessionId: null,
  piRpcSessionIds: [],
  piRpcSessionIdByBridgeId: {},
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

    liveSessionChanged(state, action: PayloadAction<number | null>) {
      state.liveTerminalSessionId = action.payload;
    },

    piRpcSessionRegistered(
      state,
      action: PayloadAction<number | { bridgeSessionId: number; rpcSessionId: string }>,
    ) {
      const bridgeSessionId =
        typeof action.payload === "number" ? action.payload : action.payload.bridgeSessionId;
      if (!state.piRpcSessionIds.includes(bridgeSessionId)) {
        state.piRpcSessionIds.push(bridgeSessionId);
      }
      if (typeof action.payload !== "number") {
        state.piRpcSessionIdByBridgeId[bridgeSessionId] = action.payload.rpcSessionId;
      }
    },

    piRpcSessionUnregistered(state, action: PayloadAction<number>) {
      const sid = action.payload;
      state.piRpcSessionIds = state.piRpcSessionIds.filter((id) => id !== sid);
      delete state.piRpcSessionIdByBridgeId[sid];
      if (state.liveTerminalSessionId === sid) {
        state.liveTerminalSessionId = null;
      }
    },
  },
});

export const {
  agentBusy,
  agentIdle,
  fileEditing,
  fileEdited,
  taskActivated,
  harnessSessionEnded,
  liveSessionChanged: userLiveSessionChanged,
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
} = harnessSlice.actions;

/** Log digest: what changed in harness state after an action. */
const harnessLogDigest = (state: HarnessState): Record<string, unknown> => ({
  "harness.activeSessions": Object.keys(state.sessionStatuses).length,
  "harness.liveSessionId": state.liveTerminalSessionId,
  "harness.activitySessions": Object.keys(state.sessionActivity).length,
  "harness.piRpcSessions": state.piRpcSessionIds.length,
});

// Register digest with the action log middleware so harness state appears in log entries.
import { registerSliceLogDigest } from "../middleware/actionLog";
registerSliceLogDigest("harness", harnessLogDigest as (state: unknown) => Record<string, unknown>);
