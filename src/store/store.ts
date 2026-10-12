import { configureStore } from "@reduxjs/toolkit";
import { harnessSlice } from "./slices/harnessSlice";
import { sessionsSlice } from "./slices/sessionsSlice";
import { selectionSlice } from "../features/workspace/state/selectionSlice";
import { tabsSlice } from "../features/editor/state/tabsSlice";
import { gitSlice } from "../features/git/state/gitSlice";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import { sourceBrowserSlice } from "../features/workspace/state/sourceBrowserSlice";
import { uiPrefsSlice } from "./slices/uiPrefsSlice";
import { recentsSlice } from "../features/editor/state/recentsSlice";
import { modalSlice } from "../features/workspace/state/modalSlice";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import { diffRecordsSlice } from "./slices/diffRecordsSlice";
import { ciMonitorSlice } from "../features/monitoring/state/ciMonitorSlice";
import { remoteCiMonitorSlice } from "../features/monitoring/state/remoteCiMonitorSlice";
import { networkAvailabilitySlice } from "../features/monitoring/state/networkAvailabilitySlice";
import { actionLogMiddleware } from "./middleware/actionLog";
import { uiProfilerMiddleware } from "./middleware/uiProfiler";
import { getPivanStorageItem } from "../lib/pivanStorage";
import { cockpitReadModelLifetimeMiddleware } from "../features/cockpit/state/readModelLifetime";

/**
 * Create the Redux store.
 *
 * Middleware chain:
 * 1. RTK default middleware (thunk, immutability check, serializability check)
 * 2. Cockpit read-model lifetime refresh after existing removal/clear facts
 * 3. UI profiler and conditionally enabled action logging
 */
export const store = configureStore({
  reducer: {
    harness: harnessSlice.reducer,
    sessions: sessionsSlice.reducer,
    selection: selectionSlice.reducer,
    tabs: tabsSlice.reducer,
    git: gitSlice.reducer,
    workspace: workspaceSlice.reducer,
    sourceBrowser: sourceBrowserSlice.reducer,
    uiPrefs: uiPrefsSlice.reducer,
    recents: recentsSlice.reducer,
    modal: modalSlice.reducer,
    piRpc: piRpcSlice.reducer,
    diffRecords: diffRecordsSlice.reducer,
    ciMonitor: ciMonitorSlice.reducer,
    remoteCiMonitor: remoteCiMonitorSlice.reducer,
    networkAvailability: networkAvailabilitySlice.reducer,
  },
  middleware: (getDefaultMiddleware) => {
    const chain = getDefaultMiddleware();
    const override = getPivanStorageItem("state-log");
    const defaultOverride = import.meta.env.VITE_PIVAN_STATE_LOG_DEFAULT;
    const devDefaultEnabled = import.meta.env.DEV && defaultOverride !== "off";
    // Dev by default unless launch env disables it; release only when explicitly forced on.
    chain.push(cockpitReadModelLifetimeMiddleware, uiProfilerMiddleware);
    if ((devDefaultEnabled && override !== "force-off") || override === "force-on") {
      chain.push(actionLogMiddleware);
    }
    return chain;
  },
});

export type AppDispatch = typeof store.dispatch;
export type RootState = ReturnType<typeof store.getState>;
