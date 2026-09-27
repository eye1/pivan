/**
 * Test store factory — createTestStore().
 *
 * Returns a typed Redux store with the app reducer set pre-configured,
 * matching the production config in store/store.ts. Accepts optional preloaded state
 * for per-test seeding.
 */
import { configureStore } from "@reduxjs/toolkit";
import { workspaceDriftSlice } from "../../features/preferences/state/workspaceDriftSlice";
import { harnessSlice } from "../../store/slices/harnessSlice";
import { sessionsSlice } from "../../store/slices/sessionsSlice";
import { selectionSlice } from "../../features/workspace/state/selectionSlice";
import { tabsSlice } from "../../features/editor/state/tabsSlice";
import { gitSlice } from "../../features/git/state/gitSlice";
import { workspaceSlice } from "../../features/workspace/state/workspaceSlice";
import { sourceBrowserSlice } from "../../features/workspace/state/sourceBrowserSlice";
import { uiPrefsSlice } from "../../store/slices/uiPrefsSlice";
import { recentsSlice } from "../../features/editor/state/recentsSlice";
import { modalSlice } from "../../features/workspace/state/modalSlice";
import { piRpcSlice } from "../../features/session-interaction/state/piRpcSlice";
import { diffRecordsSlice } from "../../store/slices/diffRecordsSlice";
import { ciMonitorSlice } from "../../features/monitoring/state/ciMonitorSlice";
import { remoteCiMonitorSlice } from "../../features/monitoring/state/remoteCiMonitorSlice";
import { networkAvailabilitySlice } from "../../features/monitoring/state/networkAvailabilitySlice";
import type { RootState } from "../../store/store";

const ALL_REDUCERS = {
  harness: harnessSlice.reducer,
  sessions: sessionsSlice.reducer,
  selection: selectionSlice.reducer,
  tabs: tabsSlice.reducer,
  git: gitSlice.reducer,
  workspace: workspaceSlice.reducer,
  workspaceDrift: workspaceDriftSlice.reducer,
  sourceBrowser: sourceBrowserSlice.reducer,
  uiPrefs: uiPrefsSlice.reducer,
  recents: recentsSlice.reducer,
  modal: modalSlice.reducer,
  piRpc: piRpcSlice.reducer,
  diffRecords: diffRecordsSlice.reducer,
  ciMonitor: ciMonitorSlice.reducer,
  remoteCiMonitor: remoteCiMonitorSlice.reducer,
  networkAvailability: networkAvailabilitySlice.reducer,
};

/**
 * Create a test Redux store.
 *
 * Includes all production slices by default. Pass
 * `preloadedState` to seed slices before tests. The returned store is a
 * plain EnhancedStore — wrap with <Provider> for component tests, or
 * call `store.getState()` / `store.dispatch()` directly for selector/reducer
 * tests.
 */
export function createTestStore(preloadedState?: Partial<RootState>) {
  return configureStore({
    reducer: ALL_REDUCERS,
    preloadedState: preloadedState as RootState | undefined,
  });
}
