import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  hydrateSelectedWorkspace,
  loadWorkspaceFromCurrentDirectory,
  refreshWorkspaceSummary,
} from "../store/thunks/workspaceThunks";
import { createTestStore, makeWorkspaceSummary } from "./factories";
import type { RootState } from "../store/store";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const { mockScan, mockReadDir, mockClearSelection, mockSelectRoot, mockCreateScaffold } =
  vi.hoisted(() => ({
    mockScan: vi.fn(),
    mockReadDir: vi.fn(),
    mockClearSelection: vi.fn(),
    mockSelectRoot: vi.fn(),
    mockCreateScaffold: vi.fn(),
  }));

vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: () => mockScan(),
  readWorkspaceDirectory: (path: string) => mockReadDir(path),
  clearWorkspaceSelection: () => mockClearSelection(),
  selectWorkspaceRoot: (path: string) => mockSelectRoot(path),
  createWorkspaceScaffold: (path: string, confirmed: boolean) =>
    mockCreateScaffold(path, confirmed),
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
    const store = createTestStore();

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
    const store = createTestStore();

    await store.dispatch(loadWorkspaceFromCurrentDirectory());

    const state = store.getState() as RootState;
    expect(state.uiPrefs.workspaceError).toBeTruthy();
    expect(state.uiPrefs.workspaceError).toContain("no workspace found");
  });

  it("loads workspace even when root directory read fails", async () => {
    mockScan.mockResolvedValue(WS);
    mockReadDir.mockRejectedValue(new Error("permission denied"));
    const store = createTestStore();

    await store.dispatch(loadWorkspaceFromCurrentDirectory());

    const state = store.getState() as RootState;
    expect(state.workspace.summary).toEqual(WS);
    expect(state.uiPrefs.workspaceError).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// hydrateSelectedWorkspace
// ---------------------------------------------------------------------------

describe("workspaceThunks — hydrateSelectedWorkspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("hydrates the selected workspace summary without falling back to a fresh scan", async () => {
    const selected = makeWorkspaceSummary({ root: "/selected-workspace" });
    mockScan.mockResolvedValue(makeWorkspaceSummary({ root: "/fallback-workspace" }));
    mockReadDir.mockResolvedValue([
      { name: "AGENTS.md", path: "/selected-workspace/AGENTS.md", isDirectory: false },
    ]);
    const store = createTestStore();

    await store.dispatch(hydrateSelectedWorkspace(selected));

    const state = store.getState() as RootState;
    expect(mockScan).not.toHaveBeenCalled();
    expect(mockReadDir).toHaveBeenCalledWith("/selected-workspace");
    expect(state.workspace.summary?.root).toBe("/selected-workspace");
    expect(state.workspace.directoryEntries["/selected-workspace"]).toHaveLength(1);
    expect(state.selection.taskPath).toBeNull();
    expect(state.uiPrefs.workspaceError).toBeNull();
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
    const store = createTestStore();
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

  it("rejects a stale scan completion after a newer refresh wins", async () => {
    let resolveFirst!: (summary: typeof WS) => void;
    const firstScan = new Promise<typeof WS>((resolve) => {
      resolveFirst = resolve;
    });
    const newer = makeWorkspaceSummary({ root: "/ws-newer" });
    mockScan.mockImplementationOnce(() => firstScan).mockResolvedValueOnce(newer);
    const store = createTestStore();

    const first = store.dispatch(refreshWorkspaceSummary());
    const second = store.dispatch(refreshWorkspaceSummary());
    await second;
    resolveFirst(WS);
    const stale = await first;

    expect(stale.payload).toBeNull();
    expect((store.getState() as RootState).workspace.summary?.root).toBe("/ws-newer");
  });

  it("returns null and sets error on scan failure", async () => {
    mockScan.mockRejectedValue(new Error("scan failed"));
    const store = createTestStore();

    const result = await store.dispatch(refreshWorkspaceSummary());

    // createAsyncThunk returns rejected, .unwrap() would throw, but the thunk catches
    // and returns null via the returned value in the catch block
    expect(result.type).toBe("workspace/refreshSummary/fulfilled");
    const state = store.getState() as RootState;
    expect(state.uiPrefs.workspaceError).toBeTruthy();
    expect(state.uiPrefs.workspaceError).toContain("scan failed");
  });
});
