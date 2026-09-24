import type { AppDispatch } from "../../store/store";
import {
  workspaceAutoSyncRequested,
  workspaceAutoSyncReceived,
} from "../../store/slices/uiPrefsSlice";
import type { WorkspaceAutoSyncPreference } from "../../shared/workspaceAutoSync";

const requests = new Map<string, WorkspaceAutoSyncPreference>();
export function autoSyncFixture(root = "/ws", enabled = true) {
  const key = `${root}:${enabled}`;
  if (!requests.has(key)) requests.set(key, { workspaceRoot: root, enabled, revision: 1 });
  return { root, value: requests.get(key)!, requestId: "fixture", applying: false, error: null };
}

export function resolveAutoSyncFixture(dispatch: AppDispatch, root = "/ws", enabled = true) {
  dispatch(workspaceAutoSyncRequested({ root, requestId: "fixture" }));
  dispatch(
    workspaceAutoSyncReceived({
      requestId: "fixture",
      value: autoSyncFixture(root, enabled).value,
    }),
  );
}
