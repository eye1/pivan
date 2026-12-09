import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { queryPullRequestState } from "../../../services/pullRequestState";
import type { RootState } from "../../../store/store";
import type {
  collectPullRequestStateRequests,
  PullRequestStateChecks,
} from "../model/prDeliveryFeedback";

export const selectPullRequestStateChecks = (state: RootState) => state.pullRequestStates;

export const checkRecordedPullRequest = createAsyncThunk<
  { state: string; checkedAt: string },
  ReturnType<typeof collectPullRequestStateRequests>[number],
  { state: RootState }
>(
  "pullRequestStates/check",
  async ({ prRef, repoPath }) => {
    const { state, checkedAt } = await queryPullRequestState(prRef, repoPath);
    return { state, checkedAt };
  },
  { condition: ({ key }, { getState }) => !selectPullRequestStateChecks(getState())[key] },
);

const initialState: PullRequestStateChecks = {};

export const pullRequestStateSlice = createSlice({
  name: "pullRequestStates",
  initialState,
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(checkRecordedPullRequest.pending, (state, { meta }) => {
        state[meta.arg.key] = { status: "pending" };
      })
      .addCase(checkRecordedPullRequest.fulfilled, (state, { meta, payload }) => {
        state[meta.arg.key] = { status: "checked", ...payload };
      })
      .addCase(checkRecordedPullRequest.rejected, (state, { meta, error }) => {
        state[meta.arg.key] = { status: "failed", error: error.message || "GitHub check failed" };
      });
  },
});
