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

export const cockpitReadModelLifetimeMiddleware: Middleware<object, RootState> =
  (api) => (next) => (action) => {
    try {
      return next(action);
    } finally {
      if (isCockpitLifetimeFact(action)) {
        selectCockpitArtifactView(api.getState());
      }
    }
  };
