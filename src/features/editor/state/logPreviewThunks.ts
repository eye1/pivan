import { createAsyncThunk } from "@reduxjs/toolkit";
import type { AppDispatch, RootState } from "../../../store/store";
import type { LogTailSnapshot } from "../../../shared/logTail";
import { readLogTail, openOutsidePreviewInDefaultApp } from "../../../services/workspace";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import { formatError } from "../../../lib/format";
import { openLogPreview, readLogSnapshot, type LogPreviewRequest } from "../application/logPreview";
import { logPreviewOpened, logSnapshotReceived, userTabActivated } from "./tabsSlice";
import { fileOpened } from "./recentsSlice";
let lifetime = 0;

export const logSnapshot = (workspace: string, path: string) =>
  readLogSnapshot(readLogTail, workspace, path);

export const userOpenLogPreview = createAsyncThunk<void, LogPreviewRequest>(
  "tabs/userOpenLogPreview",
  (request, { dispatch, getState, signal }) =>
    openLogPreview(request, {
      state: () => {
        const { workspace, tabs } = getState() as RootState;
        return {
          owner: workspace.summary,
          activeTabId: tabs.activeTabId,
          activation: tabs.activationRequestId,
          order: tabs.order,
          tabs: tabs.byId,
          aborted: signal.aborted,
        };
      },
      activate: (id) => dispatch(userTabActivated(id)),
      read: readLogTail,
      openOutside: (workspace, path) => openOutsidePreviewInDefaultApp(workspace, path, true),
      opened: (snapshot) =>
        dispatch(
          logPreviewOpened({
            workspace: request.workspace,
            snapshot,
            lifetime: `${Date.now()}:${++lifetime}`,
          }),
        ),
      visited: (path) => dispatch(fileOpened({ path, source: "project" })),
      clearError: () => dispatch(workspaceErrorSet(null)),
      reportError: (error) =>
        dispatch(workspaceErrorSet(formatError(error, `open file ${request.path}`))),
    }),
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
