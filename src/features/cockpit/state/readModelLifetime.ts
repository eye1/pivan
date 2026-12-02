import { isAnyOf, type Middleware } from "@reduxjs/toolkit";
import type { RootState } from "../../../store/store";
import { harnessSlice } from "../../../store/slices/harnessSlice";
import { sessionsSlice } from "../../../store/slices/sessionsSlice";
import { selectCockpitArtifactView } from "./cockpitSelectors";

const isCockpitLifetimeFact = isAnyOf(
  harnessSlice.actions.harnessSessionEnded,
  harnessSlice.actions.piRpcSessionUnregistered,
  sessionsSlice.actions.sessionRemoved,
  sessionsSlice.actions.sessionCleared,
);

/** Registered by app composition; no IO, extra dispatch, navigation or fact mutation. */
export const cockpitReadModelLifetimeMiddleware: Middleware<object, RootState> =
  (api) => (next) => (action) => {
    try {
      return next(action);
    } finally {
      if (isCockpitLifetimeFact(action)) {
        // A hidden/unmounted Cockpit has no subscriber to update this global cache.
        // Weak-cache clearing alone leaves Reselect's strong lastResult unchanged.
        // Refresh the artifact composite from current post-reducer state, even
        // if a subscriber throws after reduction. Other live sessions keep their facts.
        selectCockpitArtifactView(api.getState());
      }
    }
  };
