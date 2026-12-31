import { createSelector, createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { RootState } from "../../../store/store";

type BackgroundTaskJob = {
  id: string;
  workspaceRoot: string;
  label: string;
  startedAt: number;
};

const initialState: { jobs: BackgroundTaskJob[] } = { jobs: [] };

export const backgroundTaskJobsSlice = createSlice({
  name: "backgroundTaskJobs",
  initialState,
  reducers: {
    added(state, action: PayloadAction<BackgroundTaskJob>) {
      state.jobs.push(action.payload);
    },
    removed(state, action: PayloadAction<string>) {
      const index = state.jobs.findIndex(({ id }) => id === action.payload);
      if (index !== -1) state.jobs.splice(index, 1);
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
