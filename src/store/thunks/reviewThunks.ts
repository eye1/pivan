import { createAsyncThunk } from "@reduxjs/toolkit";
import { reviewCommentAdded } from "../slices/sessionsSlice";
import { cockpitRailExpandedSet, cockpitRailPanelSet } from "../slices/uiPrefsSlice";

/**
 * Add a review comment and auto-open the review panel if not already open.
 *
 * T065 Path B: the auto-open is a direct consequence of the user action
 * (no ref, no effect, no "previous value" detection).
 */
export const addReviewComment = createAsyncThunk<
  void,
  {
    sessionId: number;
    turnId: string;
    filePath: string | null;
    lineStart: number | null;
    lineEnd: number | null;
    body: string;
  }
>("review/addComment", async (params, { dispatch }) => {
  dispatch(reviewCommentAdded(params));
  dispatch(cockpitRailPanelSet("review"));
  dispatch(cockpitRailExpandedSet(true));
});
