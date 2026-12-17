import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { AgentStatus } from "../../types";
import type { PiSessionLaunchIdentity } from "../../shared/piSessionIdentity";

export interface CreateSessionIntake {
  taskTypeLabel: string;
  idea: string;
  delegated?: { brief: string | null };
  activityIdentityGeneration: number;
}

type RegisteredLaunchIdentity = PiSessionLaunchIdentity & { createIntake?: CreateSessionIntake };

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
  pendingPiRpcSessionId: string | null;
  piRpcSessionIds: number[];
  piRpcSessionIdByCockpitId: Record<number, string>;
  piRpcSessionLabelByCockpitId: Record<number, string>;
  piRpcSessionConfirmedLabelByCockpitId?: Record<number, true>;
  piRpcSessionLaunchIdentityByCockpitId: Record<number, RegisteredLaunchIdentity>;
  piRpcSessionContextByCockpitId: Record<number, PiRpcSessionContext>;
}

const initialState: HarnessState = {
  sessionStatuses: {},
  liveCockpitSessionId: null,
  pendingPiRpcSessionId: null,
  piRpcSessionIds: [],
  piRpcSessionIdByCockpitId: {},
  piRpcSessionLabelByCockpitId: {},
  piRpcSessionLaunchIdentityByCockpitId: {},
  piRpcSessionContextByCockpitId: {},
};

function selectHasConfirmedPiSessionLabel(state: HarnessState, cockpitSessionId: number): boolean {
  return state.piRpcSessionConfirmedLabelByCockpitId?.[cockpitSessionId] === true;
}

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
      state.pendingPiRpcSessionId = null;
    },
    userPendingPiSessionSelected(state, action: PayloadAction<string>) {
      state.pendingPiRpcSessionId = action.payload;
      state.liveCockpitSessionId = null;
    },

    piRpcSessionRegistered(
      state,
      action: PayloadAction<
        | number
        | {
            cockpitSessionId: number;
            rpcSessionId: string;
            label?: string | null;
            launchIdentity?: RegisteredLaunchIdentity;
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
          if (selectHasConfirmedPiSessionLabel(state, cockpitSessionId)) {
            delete state.piRpcSessionLabelByCockpitId[cockpitSessionId];
            delete state.piRpcSessionConfirmedLabelByCockpitId?.[cockpitSessionId];
          }
        }
        state.piRpcSessionIdByCockpitId[cockpitSessionId] = action.payload.rpcSessionId;
        if (state.pendingPiRpcSessionId === action.payload.rpcSessionId) {
          state.liveCockpitSessionId = cockpitSessionId;
          state.pendingPiRpcSessionId = null;
        }
        const label = action.payload.label?.trim();
        if (label && !selectHasConfirmedPiSessionLabel(state, cockpitSessionId)) {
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
      const { cockpitSessionId } = action.payload;
      state.piRpcSessionLabelByCockpitId[cockpitSessionId] = label;
      state.piRpcSessionConfirmedLabelByCockpitId ??= {};
      state.piRpcSessionConfirmedLabelByCockpitId[cockpitSessionId] = true;
    },

    piRpcSessionUnregistered(state, action: PayloadAction<number>) {
      const sid = action.payload;
      state.piRpcSessionLabelByCockpitId ??= {};
      state.piRpcSessionContextByCockpitId ??= {};
      state.piRpcSessionIds = state.piRpcSessionIds.filter((id) => id !== sid);
      delete state.piRpcSessionIdByCockpitId[sid];
      delete state.piRpcSessionLabelByCockpitId[sid];
      delete state.piRpcSessionConfirmedLabelByCockpitId?.[sid];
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
  userPendingPiSessionSelected,
  piRpcSessionRegistered,
  piRpcSessionLabelChanged,
  piRpcSessionUnregistered,
} = harnessSlice.actions;

const harnessLogDigest = (state: HarnessState): Record<string, unknown> => ({
  "harness.activeSessions": Object.keys(state.sessionStatuses).length,
  "harness.liveSessionId": state.liveCockpitSessionId,
  "harness.piRpcSessions": state.piRpcSessionIds.length,
});

import { registerSliceLogDigest } from "../middleware/actionLog";
registerSliceLogDigest("harness", harnessLogDigest as (state: unknown) => Record<string, unknown>);
