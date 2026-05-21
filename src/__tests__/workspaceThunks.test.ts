import { describe, it, expect, vi, beforeEach } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import { workspaceSlice } from "../store/slices/workspaceSlice";
import { selectionSlice } from "../store/slices/selectionSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import {
  loadWorkspaceFromCurrentDirectory,
  refreshWorkspaceSummary,
} from "../store/thunks/workspaceThunks";
import { makeWorkspaceSummary } from "./factories";
import type { RootState } from "../store/store";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const { mockScan, mockReadDir } = vi.hoisted(() => ({
  mockScan: vi.fn(),
  mockReadDir: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: () => mockScan(),
  readWorkspaceDirectory: (path: string) => mockReadDir(path),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const WS = makeWorkspaceSummary({
  root: "/ws",
  epics: [
    {
      id: "E0001",
      slug: "test-epic",
      path: "/ws/epics/E0001-test-epic",
      statusText: "In progress",
      tasks: [],
    },
  ],
  repos: [],
});

function createStore() {
  return configureStore({
    reducer: {
      workspace: workspaceSlice.reducer,
      selection: selectionSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
    },
  });
}

// ---------------------------------------------------------------------------
// loadWorkspaceFromCurrentDirectory
// ---------------------------------------------------------------------------

describe("workspaceThunks — loadWorkspaceFromCurrentDirectory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loads workspace summary and root directory entries", async () => {
    mockScan.mockResolvedValue(WS);
    mockReadDir.mockResolvedValue([
      { name: "README.md", path: "/ws/README.md", isDirectory: false },
      { name: "epics", path: "/ws/epics", isDirectory: true },
    ]);
    const store = createStore();

    await store.dispatch(loadWorkspaceFromCurrentDirectory());

    const state = store.getState() as RootState;
    expect(state.workspace.summary).toEqual(WS);
    expect(state.workspace.directoryEntries["/ws"]).toHaveLength(2);
    expect(state.workspace.loadingDirectories).not.toContain("/ws");
    expect(state.uiPrefs.workspaceError).toBeNull();
    // Selection is cleared on fresh load
    expect(state.selection.taskPath).toBeNull();
  });

  it("surfaces scan failure as workspace error", async () => {
    mockScan.mockRejectedValue(new Error("no workspace found"));
    const store = createStore();

    await store.dispatch(loadWorkspaceFromCurrentDirectory());

    const state = store.getState() as RootState;
    expect(state.uiPrefs.workspaceError).toBeTruthy();
    expect(state.uiPrefs.workspaceError).toContain("no workspace found");
  });

  it("loads workspace even when root directory read fails", async () => {
    mockScan.mockResolvedValue(WS);
    mockReadDir.mockRejectedValue(new Error("permission denied"));
    const store = createStore();

    await store.dispatch(loadWorkspaceFromCurrentDirectory());

    const state = store.getState() as RootState;
    expect(state.workspace.summary).toEqual(WS);
    expect(state.uiPrefs.workspaceError).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// refreshWorkspaceSummary
// ---------------------------------------------------------------------------

describe("workspaceThunks — refreshWorkspaceSummary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refreshes workspace summary in-place", async () => {
    mockScan.mockResolvedValue(WS);
    const store = createStore();
    // Pre-populate with stale data
    store.dispatch({
      type: "workspace/loaded",
      payload: makeWorkspaceSummary({ root: "/ws-old" }),
    });

    const result = await store.dispatch(refreshWorkspaceSummary());

    expect(result.payload).toEqual(WS);
    const state = store.getState() as RootState;
    expect(state.workspace.summary?.root).toBe("/ws");
    expect(state.uiPrefs.workspaceError).toBeNull();
  });

  it("returns null and sets error on scan failure", async () => {
    mockScan.mockRejectedValue(new Error("scan failed"));
    const store = createStore();

    const result = await store.dispatch(refreshWorkspaceSummary());

    // createAsyncThunk returns rejected, .unwrap() would throw, but the thunk catches
    // and returns null via the returned value in the catch block
    expect(result.type).toBe("workspace/refreshSummary/fulfilled");
    const state = store.getState() as RootState;
    expect(state.uiPrefs.workspaceError).toBeTruthy();
    expect(state.uiPrefs.workspaceError).toContain("scan failed");
  });
});
