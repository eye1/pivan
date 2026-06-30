import { beforeEach, describe, expect, it, vi } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import { workspaceSlice, workspaceLoaded } from "../store/slices/workspaceSlice";
import { selectionSlice } from "../store/slices/selectionSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import {
  revealFileInProjectBrowser,
  revealTaskPathInProjectBrowser,
  syncDirectoryOpenState,
} from "../store/thunks/workspaceThunks";
import { makeWorkspaceSummary } from "./factories";
import type { RootState } from "../store/store";

const { mockReadDir } = vi.hoisted(() => ({
  mockReadDir: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: vi.fn(),
  readWorkspaceDirectory: (path: string) => mockReadDir(path),
  clearWorkspaceSelection: vi.fn(),
  selectWorkspaceRoot: vi.fn(),
  createWorkspaceScaffold: vi.fn(),
}));

const WS = makeWorkspaceSummary({ root: "/ws" });

function createStore() {
  return configureStore({
    reducer: {
      workspace: workspaceSlice.reducer,
      selection: selectionSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
    },
  });
}

describe("workspaceThunks extra coverage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reveals a file by loading ancestors, opening sidebar project view, and selecting the file", async () => {
    mockReadDir.mockResolvedValue([]);
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));

    await store.dispatch(revealFileInProjectBrowser({ filePath: "/ws/src/lib/format.ts" }));

    const state = store.getState() as RootState;
    expect(mockReadDir.mock.calls.map((call) => call[0])).toEqual([
      "/ws",
      "/ws/src",
      "/ws/src/lib",
    ]);
    expect(state.uiPrefs.sidebarView).toBe("project");
    expect(state.workspace.expandedPaths).toEqual(["/ws/src", "/ws/src/lib"]);
    expect(state.workspace.projectSelectedPath).toBe("/ws/src/lib/format.ts");
  });

  it("returns early when revealTaskPathInProjectBrowser receives null", async () => {
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));

    await store.dispatch(revealTaskPathInProjectBrowser({ taskPath: null }));

    expect(mockReadDir).not.toHaveBeenCalled();
  });

  it("loads a directory before syncing open state when it is not already loaded", async () => {
    mockReadDir.mockResolvedValue([]);
    const store = createStore();

    await store.dispatch(syncDirectoryOpenState({ path: "/ws/src", isOpen: true }));

    const state = store.getState() as RootState;
    expect(mockReadDir).toHaveBeenCalledWith("/ws/src");
    expect(state.workspace.expandedPaths).toContain("/ws/src");
  });

  it("closes a directory without reloading it", async () => {
    const store = configureStore({
      reducer: {
        workspace: workspaceSlice.reducer,
        selection: selectionSlice.reducer,
        uiPrefs: uiPrefsSlice.reducer,
      },
      preloadedState: {
        workspace: {
          ...workspaceSlice.getInitialState(),
          expandedPaths: ["/ws/src"],
        },
      },
    });

    await store.dispatch(syncDirectoryOpenState({ path: "/ws/src", isOpen: false }));

    const state = store.getState() as RootState;
    expect(mockReadDir).not.toHaveBeenCalled();
    expect(state.workspace.expandedPaths).toEqual([]);
  });
});
