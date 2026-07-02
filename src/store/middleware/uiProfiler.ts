import type { Middleware } from "@reduxjs/toolkit";
import {
  recordUiProfilerContext,
  recordUiProfilerTiming,
} from "../../lib/uiResponsivenessProfiler";
import type { RootState } from "../store";

export const uiProfilerMiddleware: Middleware<object, RootState> = () => (next) => (action) => {
  const actionObj = action as { type?: string };
  const actionType = actionObj.type ?? "unknown";
  recordUiProfilerContext("redux-action", actionType);
  const started = performance.now();
  try {
    return next(action);
  } finally {
    recordUiProfilerTiming({
      sourceKind: "redux-action",
      sourceLabel: actionType,
      durationMs: performance.now() - started,
    });
  }
};
