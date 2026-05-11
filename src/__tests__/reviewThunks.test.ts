import { describe, it, expect } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { addReviewComment } from "../store/thunks/reviewThunks";
import type { RootState } from "../store/store";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createStore() {
  return configureStore({
    reducer: {
      sessions: sessionsSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
    },
  });
}

const COMMENT_PARAMS = {
  sessionId: 1,
  turnId: "t1",
  filePath: "/a.ts",
  lineStart: 5,
  lineEnd: 5,
  body: "looks good",
};

// ---------------------------------------------------------------------------
// addReviewComment
// ---------------------------------------------------------------------------

describe("addReviewComment thunk", () => {
  it("dispatches reviewCommentAdded and opens the review panel", async () => {
    const store = createStore();

    await store.dispatch(addReviewComment(COMMENT_PARAMS));

    const state = store.getState() as RootState;

    // Comment was added
    const comments = state.sessions.byId[1]?.reviewComments ?? [];
    expect(comments.length).toBe(1);
    expect(comments[0].body).toBe("looks good");
    expect(comments[0].turnId).toBe("t1");

    // Review panel is now open
    expect(state.uiPrefs.activeCockpitRailPanel).toBe("review");
    expect(state.uiPrefs.isCockpitRailExpanded).toBe(true);
  });

  it("opens review panel even when it's already on a different panel", async () => {
    const store = createStore();
    // Pre-set to a different panel
    store.dispatch({ type: "uiPrefs/cockpitRailPanelSet", payload: "checklist" });
    store.dispatch({ type: "uiPrefs/cockpitRailExpandedSet", payload: false });

    await store.dispatch(addReviewComment(COMMENT_PARAMS));

    const state = store.getState() as RootState;
    expect(state.uiPrefs.activeCockpitRailPanel).toBe("review");
    expect(state.uiPrefs.isCockpitRailExpanded).toBe(true);
  });

  it("adds multiple comments without issue", async () => {
    const store = createStore();

    await store.dispatch(addReviewComment(COMMENT_PARAMS));
    await store.dispatch(addReviewComment({ ...COMMENT_PARAMS, lineStart: 10, body: "also here" }));

    const state = store.getState() as RootState;
    const comments = state.sessions.byId[1]?.reviewComments ?? [];
    expect(comments.length).toBe(2);
    expect(comments[0].body).toBe("looks good");
    expect(comments[1].body).toBe("also here");
  });
});
