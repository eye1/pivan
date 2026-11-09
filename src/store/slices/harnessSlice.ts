import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { AgentStatus } from "../../types";
import type { PiRpcDiffPayload } from "../../types/piRpcDiff";
import type { SessionActivity } from "../../shared/cockpitFacts";
import { applySessionActivityEvent } from "../../shared/cockpitActivity";
import type { PiSessionLaunchIdentity } from "../../shared/piSessionIdentity";

// Harness slice — owns agent activity state, session statuses, and the
// active/live Pi cockpit session IDs.

type SessionActivityBySession = Record<number, SessionActivity>;

interface PiRpcSessionContext {
  cockpitSessionId: number;
  rpcSessionId: string;
  runId: string | null;
  epicId: string | null;
  taskId: string;
  taskSlug: string;
  taskPath: string;
  version?: string | null;
}

type PiRpcSessionContextInput = Omit<PiRpcSessionContext, "cockpitSessionId" | "rpcSessionId">;

interface HarnessState {
  sessionStatuses: Record<number, AgentStatus>;
  sessionActivity: SessionActivityBySession;
  liveCockpitSessionId: number | null;
  /** Numeric cockpit session IDs assigned to native Pi RPC tabs. */
  piRpcSessionIds: number[];
  /** Pi RPC UUID keyed by numeric cockpit session ID. */
  piRpcSessionIdByCockpitId: Record<number, string>;
  /** Optional display labels for Pi RPC tabs keyed by numeric cockpit session ID. */
  piRpcSessionLabelByCockpitId: Record<number, string>;
  /** Transient launch intent for registered sessions; never inferred from compact names. */
  piRpcSessionLaunchIdentityByCockpitId: Record<number, PiSessionLaunchIdentity>;
  /** Explicit Kanban task context keyed by numeric cockpit session ID. */
  piRpcSessionContextByCockpitId: Record<number, PiRpcSessionContext>;
}

const initialState: HarnessState = {
  sessionStatuses: {},
  sessionActivity: {},
  liveCockpitSessionId: null,
  piRpcSessionIds: [],
  piRpcSessionIdByCockpitId: {},
  piRpcSessionLabelByCockpitId: {},
  piRpcSessionLaunchIdentityByCockpitId: {},
  piRpcSessionContextByCockpitId: {},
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
        diffPayload?: PiRpcDiffPayload;
        diffRecordId?: string;
      }>,
    ) {
      const { sessionId, filePaths, now, diffPayload, diffRecordId } = action.payload;
      state.sessionActivity = applySessionActivityEvent(state.sessionActivity, sessionId, {
        type: "file-edited",
        filePaths,
        now,
        diffPayload,
        diffRecordId,
      });
    },

    taskActivated(state, action: PayloadAction<{ sessionId: number; now?: number }>) {
      const { sessionId } = action.payload;
      state.sessionActivity = applySessionActivityEvent(state.sessionActivity, sessionId, {
        type: "task-activated",
      });
    },

    sessionActivityLoaded(
      state,
      action: PayloadAction<{ sessionId: number; activity: SessionActivity }>,
    ) {
      state.sessionActivity[action.payload.sessionId] = action.payload.activity;
    },

    harnessSessionEnded(state, action: PayloadAction<{ sessionId: number }>) {
      const { sessionId } = action.payload;
      delete state.sessionStatuses[sessionId];
      state.sessionActivity = applySessionActivityEvent(state.sessionActivity, sessionId, {
        type: "session-ended",
      });
    },

    liveSessionChanged(state, action: PayloadAction<number | null>) {
      state.liveCockpitSessionId = action.payload;
    },

    piRpcSessionRegistered(
      state,
      action: PayloadAction<
        | number
        | {
            cockpitSessionId: number;
            rpcSessionId: string;
            label?: string | null;
            launchIdentity?: PiSessionLaunchIdentity;
            context?: PiRpcSessionContextInput | null;
          }
      >,
    ) {
      const cockpitSessionId =
        typeof action.payload === "number" ? action.payload : action.payload.cockpitSessionId;
      state.piRpcSessionLabelByCockpitId ??= {};
      state.piRpcSessionContextByCockpitId ??= {};
      if (!state.piRpcSessionIds.includes(cockpitSessionId)) {
        state.piRpcSessionIds.push(cockpitSessionId);
      }
      if (typeof action.payload !== "number") {
        if (state.piRpcSessionIdByCockpitId[cockpitSessionId] !== action.payload.rpcSessionId) {
          delete state.piRpcSessionLaunchIdentityByCockpitId?.[cockpitSessionId];
        }
        state.piRpcSessionIdByCockpitId[cockpitSessionId] = action.payload.rpcSessionId;
        const label = action.payload.label?.trim();
        if (label) {
          state.piRpcSessionLabelByCockpitId[cockpitSessionId] = label;
        }
        if (action.payload.launchIdentity) {
          state.piRpcSessionLaunchIdentityByCockpitId ??= {};
          state.piRpcSessionLaunchIdentityByCockpitId[cockpitSessionId] =
            action.payload.launchIdentity;
        }
        const context = action.payload.context;
        if (context?.taskPath && context.taskId && context.taskSlug) {
          state.piRpcSessionContextByCockpitId[cockpitSessionId] = {
            ...context,
            cockpitSessionId,
            rpcSessionId: action.payload.rpcSessionId,
            runId: context.runId ?? null,
            epicId: context.epicId ?? null,
            ...(context.version ? { version: context.version } : {}),
          };
        }
      }
    },

    piRpcSessionLabelChanged(
      state,
      action: PayloadAction<{ cockpitSessionId: number; label: string }>,
    ) {
      const label = action.payload.label.trim();
      if (!label) return;
      state.piRpcSessionLabelByCockpitId ??= {};
      state.piRpcSessionLabelByCockpitId[action.payload.cockpitSessionId] = label;
    },

    piRpcSessionUnregistered(state, action: PayloadAction<number>) {
      const sid = action.payload;
      state.piRpcSessionLabelByCockpitId ??= {};
      state.piRpcSessionContextByCockpitId ??= {};
      state.piRpcSessionIds = state.piRpcSessionIds.filter((id) => id !== sid);
      delete state.piRpcSessionIdByCockpitId[sid];
      delete state.piRpcSessionLabelByCockpitId[sid];
      delete state.piRpcSessionLaunchIdentityByCockpitId?.[sid];
      delete state.piRpcSessionContextByCockpitId[sid];
      if (state.liveCockpitSessionId === sid) {
        state.liveCockpitSessionId = null;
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
  sessionActivityLoaded,
  harnessSessionEnded,
  liveSessionChanged: userLiveSessionChanged,
  piRpcSessionRegistered,
  piRpcSessionLabelChanged,
  piRpcSessionUnregistered,
} = harnessSlice.actions;

/** Log digest: what changed in harness state after an action. */
const harnessLogDigest = (state: HarnessState): Record<string, unknown> => ({
  "harness.activeSessions": Object.keys(state.sessionStatuses).length,
  "harness.liveSessionId": state.liveCockpitSessionId,
  "harness.activitySessions": Object.keys(state.sessionActivity).length,
  "harness.piRpcSessions": state.piRpcSessionIds.length,
});

// Register digest with the action log middleware so harness state appears in log entries.
import { registerSliceLogDigest } from "../middleware/actionLog";
registerSliceLogDigest("harness", harnessLogDigest as (state: unknown) => Record<string, unknown>);
