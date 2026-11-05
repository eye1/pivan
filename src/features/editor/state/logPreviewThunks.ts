import { createAsyncThunk } from "@reduxjs/toolkit";
import type { AppDispatch, RootState } from "../../../store/store";
import type { LogTailSnapshot } from "../../../shared/logTail";
import { readLogTail, openOutsidePreviewInDefaultApp } from "../../../services/workspace";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import { formatError } from "../../../lib/format";
import { logPreviewOpened, logSnapshotReceived, userTabActivated } from "./tabsSlice";
import { fileOpened } from "./recentsSlice";
let lifetime = 0;

export async function logSnapshot(workspace: string, path: string): Promise<LogTailSnapshot> {
  try {
    return await readLogTail(workspace, path);
  } catch (error) {
    return {
      state: "unavailable",
      path,
      text: "",
      message: String(error),
      size: 0,
      start: 0,
      version: "",
      omittedPrefix: false,
    };
  }
}

export const userOpenLogPreview = createAsyncThunk<
  void,
  { workspace: string; path: string; allowFallback?: boolean }
>(
  "tabs/userOpenLogPreview",
  async ({ workspace, path, allowFallback = true }, { dispatch, getState, signal }) => {
    const initial = getState() as RootState;
    if (initial.workspace.summary?.root !== workspace) return;
    const existing = initial.tabs.order.find((id) => {
      const tab = initial.tabs.byId[id];
      return tab.kind === "log-preview" && tab.workspace === workspace && tab.path === path;
    });
    if (existing) {
      dispatch(userTabActivated(existing));
      const tab = (getState() as RootState).tabs.byId[existing];
      if (tab?.kind === "log-preview" && tab.snapshot.state === "ready") {
        dispatch(fileOpened({ path: tab.path, source: "project" }));
        dispatch(workspaceErrorSet(null));
      }
      return;
    }
    // Reserve a user-navigation generation before IO. A later activation/open
    // or owner change must not be stolen by this older request's completion.
    dispatch(userTabActivated(initial.tabs.activeTabId));
    const activation = (getState() as RootState).tabs.activationRequestId;
    const snapshot = await logSnapshot(workspace, path);
    const current = getState() as RootState;
    if (
      signal.aborted ||
      current.workspace.summary !== initial.workspace.summary ||
      current.tabs.activationRequestId !== activation ||
      current.tabs.activeTabId !== initial.tabs.activeTabId
    )
      return;
    if (snapshot.state === "rejected" && allowFallback) {
      try {
        const openedExternally = await openOutsidePreviewInDefaultApp(workspace, path, true);
        const latest = getState() as RootState;
        if (
          signal.aborted ||
          latest.workspace.summary !== initial.workspace.summary ||
          latest.tabs.activationRequestId !== activation ||
          latest.tabs.activeTabId !== initial.tabs.activeTabId
        )
          return;
        if (openedExternally) {
          dispatch(workspaceErrorSet(null));
          return;
        }
      } catch (error) {
        const latest = getState() as RootState;
        if (
          !signal.aborted &&
          latest.workspace.summary === initial.workspace.summary &&
          latest.tabs.activationRequestId === activation &&
          latest.tabs.activeTabId === initial.tabs.activeTabId
        )
          dispatch(workspaceErrorSet(formatError(error, `open file ${path}`)));
        return;
      }
    }
    dispatch(logPreviewOpened({ workspace, snapshot, lifetime: `${Date.now()}:${++lifetime}` }));
    const opened = getState() as RootState;
    const tab = opened.tabs.activeTabId ? opened.tabs.byId[opened.tabs.activeTabId] : null;
    // Only a readable, admitted explicit visit writes MRU; refresh facts never do.
    if (
      tab?.kind === "log-preview" &&
      tab.workspace === workspace &&
      tab.path === snapshot.path &&
      tab.snapshot.state === "ready"
    ) {
      dispatch(fileOpened({ path: tab.path, source: "project" }));
      dispatch(workspaceErrorSet(null));
    }
  },
);
export const publishLogSnapshot =
  (
    payload: {
      tabId: string;
      lifetime: string;
      workspace: string;
      request: number;
      automatic: boolean;
      snapshot: LogTailSnapshot;
    },
    owner: RootState["workspace"]["summary"],
  ) =>
  (dispatch: AppDispatch, getState: () => RootState) => {
    const current = getState().workspace.summary;
    if (current !== owner || current?.root !== payload.workspace) return;
    dispatch(logSnapshotReceived(payload));
  };
