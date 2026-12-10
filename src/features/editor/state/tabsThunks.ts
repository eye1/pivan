import { createAsyncThunk, type Dispatch, type UnknownAction } from "@reduxjs/toolkit";
import type { TaskSummary } from "../../../types";
import type { RootState } from "../../../store/store";
import { buildTabId, joinPath } from "../../../parsers/path-helpers";
import { LIVE_COCKPIT_TAB_ID } from "../../../shared/editorTabs";
import { formatError } from "../../../lib/format";
import {
  createDocumentOperations,
  type DocumentState,
  type SaveDocumentRequest,
} from "../application/documents";
import type { OpenDocumentRequest, RefreshRequest } from "../domain/documents";
import { documentIO } from "../adapters/documentIO";
import {
  tabOpened,
  fileReopenRequested,
  userTabActivated,
  tabContentLoaded,
  tabContentSaved,
  tabsRefreshedFromDisk,
} from "./tabsSlice";
import { fileOpened } from "./recentsSlice";
import {
  userCockpitShown,
  userCockpitHidden,
  workspaceErrorSet,
} from "../../../store/slices/uiPrefsSlice";
import { selectCockpitVisible } from "../../../store/selectors/uiPrefsSelectors";
import { selectActiveTab, selectOpenTabs } from "./tabsSelectors";
import { userOpenLogPreview } from "./logPreviewThunks";
import { readBuiltInAsset } from "../../../services/builtInAssets";

const documents = createDocumentOperations(documentIO);
function documentState(
  dispatch: Dispatch<UnknownAction>,
  getState: () => unknown,
  signal?: AbortSignal,
): DocumentState {
  const state = () => getState() as RootState;
  const initial = state();
  const owner = initial.workspace.summary;
  return {
    openContext: () => ({
      workspace: owner?.root ?? null,
      current: () => {
        const latest = state();
        return (
          !signal?.aborted &&
          latest.workspace.summary === owner &&
          latest.tabs.activationRequestId === initial.tabs.activationRequestId &&
          latest.tabs.focusIntentGeneration === initial.tabs.focusIntentGeneration &&
          latest.tabs.activeTabId === initial.tabs.activeTabId
        );
      },
    }),
    tabs: () => state().tabs.byId,
    catalog: () => state().sourceBrowser?.catalog ?? [],
    editRevision: (id) => state().tabs.editRevisionByTabId[id] ?? 0,
    activate: (id) => {
      dispatch(userTabActivated(id));
    },
    opened: (tab) => {
      dispatch(tabOpened(tab));
    },
    recent: (path, source) => {
      dispatch(fileOpened({ path, source }));
    },
    saved: (tabId, content, editRevision) => {
      dispatch(tabContentSaved({ tabId, content, editRevision }));
    },
    refreshed: (tabs) => {
      dispatch(tabsRefreshedFromDisk(tabs));
    },
    loaded: (tabId, content) => {
      dispatch(tabContentLoaded({ tabId, content }));
    },
    clearError: () => {
      dispatch(workspaceErrorSet(null));
    },
    reportError: (error, context) => {
      dispatch(workspaceErrorSet(formatError(error, context)));
    },
  };
}
const command = createAsyncThunk;
export const openFileWithSystemApp = command<void, { path: string; sourceCheckout?: string }>(
  "tabs/openFileWithSystemApp",
  (request, { dispatch, getState }) =>
    documents.openExternal(request, documentState(dispatch, getState)),
);
export const openFile = command<void, OpenDocumentRequest>(
  "tabs/openFile",
  async (request, { dispatch, getState, signal }) => {
    if (request.source === "project" && request.path.toLowerCase().endsWith(".log")) {
      const current = getState() as RootState;
      const workspace = current.workspace.summary?.root;
      const checkout =
        request.sourceCheckout ||
        current.sourceBrowser?.catalog.find((entry) => request.path.startsWith(`${entry.path}/`))
          ?.path;
      if (workspace)
        await dispatch(
          userOpenLogPreview(
            { workspace, path: request.path, allowFallback: !checkout },
            { signal },
          ),
        ).unwrap();
      return;
    }
    const initial = getState() as RootState;
    if (initial.tabs.byId[buildTabId(request.path, request.source)])
      dispatch(fileReopenRequested());
    else dispatch(userTabActivated(initial.tabs.activeTabId));
    await documents.open(request, documentState(dispatch, getState, signal));
  },
);
export const openBuiltInAsset = command<void, string>(
  "tabs/openBuiltInAsset",
  async (key, { dispatch, getState, signal }) => {
    const initial = getState() as RootState;
    dispatch(userTabActivated(initial.tabs.activeTabId));
    const state = documentState(dispatch, getState, signal);
    const owner = (getState() as RootState).workspace.summary;
    const activation = (getState() as RootState).tabs.activationRequestId;
    const browsingIntent = (getState() as RootState).uiPrefs.fileBrowserIntentGeneration;
    const current = () => {
      const latest = getState() as RootState;
      return (
        !signal.aborted &&
        latest.workspace.summary === owner &&
        latest.tabs.activationRequestId === activation &&
        latest.uiPrefs.fileBrowserIntentGeneration === browsingIntent
      );
    };
    const id = `built-in:${key}`;
    if (state.tabs()[id]?.kind === "built-in") {
      state.activate(id);
      return;
    }
    try {
      const { asset, content } = await readBuiltInAsset(key);
      if (!current()) return;
      if (asset.key !== key) throw new Error("Built-in identity changed");
      state.opened({
        id,
        path: asset.key,
        name: asset.relativePath,
        kind: "built-in",
        content,
        savedContent: content,
        isDirty: false,
        language: "markdown",
        isMarkdown: true,
        isImage: false,
        imageUrl: null,
        isReadOnly: true,
      });
      state.clearError();
    } catch (error) {
      if (current()) state.reportError(error, "open built-in");
    }
  },
);

export const saveTabContent = command<void, SaveDocumentRequest>(
  "tabs/saveTabContent",
  (request, { dispatch, getState }) => {
    const removal = (getState() as RootState).modal.removeWorktreeRequest;
    if (
      removal &&
      (request.path === removal.checkout.path ||
        request.path.startsWith(`${removal.checkout.path}/`))
    )
      return;
    return documents.save(request, documentState(dispatch, getState));
  },
);
export const refreshOpenCleanTabsFromDisk = command<void, RefreshRequest>(
  "tabs/refreshOpenCleanTabsFromDisk",
  (request, { dispatch, getState }) =>
    documents.refresh(request, documentState(dispatch, getState)),
);
export const refreshActiveTab = command<void, void>(
  "tabs/refreshActiveTab",
  (_, { dispatch, getState }) =>
    documents.refreshActive(
      (getState() as RootState).tabs.activeTabId,
      documentState(dispatch, getState),
    ),
);
export const openTaskArtifactForTask = command<
  void,
  { task: TaskSummary; fileName: string; source?: "task-artifact" | "task-cockpit" }
>(
  "tabs/openTaskArtifactForTask",
  async ({ task, fileName, source = "task-artifact" }, { dispatch }) => {
    await dispatch(openFile({ path: joinPath(task.path, fileName), source })).unwrap();
  },
);
export const userOpenCockpit = command<void, void>(
  "tabs/userOpenCockpit",
  async (_, { dispatch }) => {
    dispatch(userCockpitShown());
    dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
  },
);
export const userToggleCockpit = command<void, void>(
  "tabs/userToggleCockpit",
  async (_, { dispatch, getState }) => {
    const state = getState() as RootState;
    const visible = selectCockpitVisible(state);
    const activeTab = selectActiveTab(state);
    const physicalTabs = selectOpenTabs(state).filter((tab) => tab.kind !== "live-cockpit");
    if (!visible || activeTab?.kind !== "live-cockpit" || physicalTabs.length === 0) {
      await dispatch(userOpenCockpit()).unwrap();
      return;
    }
    dispatch(userCockpitHidden());
    dispatch(userTabActivated(state.tabs.previousActiveTabId));
  },
);
