import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { AgentStatus } from "../../types";
import type { PiSessionLaunchIdentity } from "../../shared/piSessionIdentity";

// Harness slice — owns agent session statuses and the active/live Pi cockpit session IDs.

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
    agentBusy(state, action: PayloadAction<{ sessionId: number }>) {
      state.sessionStatuses[action.payload.sessionId] = "busy";
    },

    agentIdle(state, action: PayloadAction<{ sessionId: number }>) {
      state.sessionStatuses[action.payload.sessionId] = "idle";
    },

    harnessSessionEnded(state, action: PayloadAction<{ sessionId: number }>) {
      delete state.sessionStatuses[action.payload.sessionId];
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
  "harness.piRpcSessions": state.piRpcSessionIds.length,
});

// Register digest with the action log middleware so harness state appears in log entries.
import { registerSliceLogDigest } from "../middleware/actionLog";
registerSliceLogDigest("harness", harnessLogDigest as (state: unknown) => Record<string, unknown>);
