import { configureStore } from "@reduxjs/toolkit";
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
import { pullRequestStateSlice } from "../../features/kanban/state/pullRequestStateSlice";
import { kanbanStartDialogSlice } from "../../features/kanban/state/kanbanStartDialogSlice";
import { backgroundTaskJobsSlice } from "../../features/kanban/state/backgroundTaskJobsSlice";
import { taskResourceSlice } from "../../features/kanban/state/taskResourceSlice";
import { ciMonitorSlice } from "../../features/monitoring/state/ciMonitorSlice";
import { remoteCiMonitorSlice } from "../../features/monitoring/state/remoteCiMonitorSlice";
import type { RootState } from "../../store/store";

const ALL_REDUCERS = {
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
  kanbanStartDialog: kanbanStartDialogSlice.reducer,
  backgroundTaskJobs: backgroundTaskJobsSlice.reducer,
  taskResources: taskResourceSlice.reducer,
  pullRequestStates: pullRequestStateSlice.reducer,
  ciMonitor: ciMonitorSlice.reducer,
  remoteCiMonitor: remoteCiMonitorSlice.reducer,
};

export function createTestStore(preloadedState?: Partial<RootState>) {
  return configureStore({
    reducer: ALL_REDUCERS,
    preloadedState: preloadedState as RootState | undefined,
  });
}
