import { createSelector, createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { RootState } from "../../../store/store";

type BackgroundTaskJob = {
  id: string;
  workspaceRoot: string;
  kind: "start" | "repair";
  label: string;
  startedAt: number;
};

type RepairFailure = { workspaceRoot: string; title: string; message: string };

const initialState: { jobs: BackgroundTaskJob[]; repairFailure: RepairFailure | null } = {
  jobs: [],
  repairFailure: null,
};

export const backgroundTaskJobsSlice = createSlice({
  name: "backgroundTaskJobs",
  initialState,
  reducers: {
    added(state, action: PayloadAction<BackgroundTaskJob>) {
      state.jobs.push(action.payload);
    },
    relabeled(state, action: PayloadAction<{ id: string; label: string }>) {
      const job = state.jobs.find(({ id }) => id === action.payload.id);
      if (job) job.label = action.payload.label;
    },
    removed(state, action: PayloadAction<string>) {
      const index = state.jobs.findIndex(({ id }) => id === action.payload);
      if (index !== -1) state.jobs.splice(index, 1);
    },
    repairFailed(state, action: PayloadAction<RepairFailure>) {
      state.repairFailure = action.payload;
    },
    repairFailureDismissed(state) {
      state.repairFailure = null;
    },
  },
});

export const backgroundTaskJobActions = backgroundTaskJobsSlice.actions;

export const selectBackgroundTaskJobs = createSelector(
  [
    (state: RootState) => state.backgroundTaskJobs.jobs,
    (state: RootState) => state.workspace.summary?.root,
  ],
  (jobs, root) =>
    jobs
      .filter(({ workspaceRoot }) => workspaceRoot === root)
      .sort((a, b) => a.startedAt - b.startedAt),
);
