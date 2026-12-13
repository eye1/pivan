import { TaskCockpitPane } from "../../features/cockpit/ui/TaskCockpitPane";
import type { PiRpcSessionState } from "../../features/session-interaction/state/piRpcSlice";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../../store/slices/harnessSlice";
import { taskRemembered } from "../../store/slices/sessionsSlice";
import type { RootState } from "../../store/store";
import type { TaskSummary } from "../../types";
import { renderWithProviders } from "../test-utils";
import { makePivanWorkspaceWithTasks } from "./scenario";
import { createTestStore } from "./store";

export const cockpitRpcId = "cockpit-rpc";

export function cockpitRpcSession(overrides: Partial<PiRpcSessionState> = {}): PiRpcSessionState {
  return {
    sessionId: cockpitRpcId,
    isConnected: true,
    isRunning: false,
    status: "idle",
    activeQuestion: null,
    error: null,
    activityLog: [],
    ...overrides,
  };
}

export function makeCockpitStore({
  task,
  session,
  state,
}: {
  task?: TaskSummary;
  session?: Partial<PiRpcSessionState>;
  state?: Partial<RootState>;
} = {}) {
  const defaults = createTestStore().getState();
  const store = createTestStore({
    ...(task && {
      workspace: { ...defaults.workspace, summary: makePivanWorkspaceWithTasks([task]) },
    }),
    ...(session && { piRpc: { sessions: { [cockpitRpcId]: cockpitRpcSession(session) } } }),
    ...state,
  });
  if (session) {
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 1, rpcSessionId: cockpitRpcId }));
    store.dispatch(userLiveSessionChanged(1));
  }
  if (task) {
    store.dispatch(taskRemembered({ sessionId: 1, taskPath: task.path }));
    store.dispatch(userLiveSessionChanged(1));
  }
  return store;
}

export function renderTaskCockpit(store = makeCockpitStore()) {
  return renderWithProviders(<TaskCockpitPane />, { store });
}
