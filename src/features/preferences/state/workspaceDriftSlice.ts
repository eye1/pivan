import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { PrerequisiteCheckResult } from "../../../shared/onboarding";

type WorkspaceDriftState = {
  root: string | null;
  lifetime: string | null;
  requestId: string | null;
  status: "unchecked" | "checking" | "ready" | "error";
  check: PrerequisiteCheckResult | null;
  checkedAt: string | null;
  error: string | null;
};

const initialState: WorkspaceDriftState = {
  root: null,
  lifetime: null,
  requestId: null,
  status: "unchecked",
  check: null,
  checkedAt: null,
  error: null,
};

export const workspaceDriftSlice = createSlice({
  name: "workspaceDrift",
  initialState,
  reducers: {
    lifetimeStarted: (_state, { payload }: PayloadAction<{ root: string; lifetime: string }>) => ({
      ...initialState,
      ...payload,
    }),
    lifetimeEnded: (state, { payload }: PayloadAction<string>) =>
      state.lifetime === payload ? initialState : state,
    checkStarted(state, { payload }: PayloadAction<{ lifetime: string; requestId: string }>) {
      if (state.lifetime !== payload.lifetime) return;
      state.requestId = payload.requestId;
      state.status = "checking";
      state.check = null;
      state.checkedAt = null;
      state.error = null;
    },
    checkCompleted(
      state,
      {
        payload,
      }: PayloadAction<{ requestId: string; check: PrerequisiteCheckResult; checkedAt: string }>,
    ) {
      if (state.requestId !== payload.requestId) return;
      state.status = "ready";
      state.check = payload.check;
      state.checkedAt = payload.checkedAt;
      state.requestId = null;
    },
    checkFailed(state, { payload }: PayloadAction<{ requestId: string; error: string }>) {
      if (state.requestId !== payload.requestId) return;
      state.status = "error";
      state.error = payload.error;
      state.requestId = null;
    },
  },
});
