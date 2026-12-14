import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  hydrateSelectedWorkspace,
  loadWorkspaceFromCurrentDirectory,
  refreshWorkspaceSummary,
  refreshWatchedWorkspaceSummary,
} from "../features/workspace/state/workspaceThunks";
import { createTestStore, makeTaskSummary, makeWorkspaceSummary } from "./factories/index";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import type { RootState } from "../store/store";
import type { WorkspaceSummaryPatch } from "../types";

const { mockScan, mockReadDir, mockPatch } = vi.hoisted(() => ({
  mockScan: vi.fn(),
  mockReadDir: vi.fn(),
  mockPatch: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: (paths?: string[]) => mockScan(paths),
  refreshWorkspaceSummaryPaths: (root: string, paths: string[]) => mockPatch(root, paths),
  readWorkspaceDirectory: (path: string) => mockReadDir(path),
}));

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

describe("workspaceThunks — refreshWorkspaceSummary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refreshes workspace summary in-place", async () => {
    mockScan.mockResolvedValue(WS);
    const store = createTestStore();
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

  it("forwards explicit fresh tasks without waiting for watcher delivery", async () => {
    mockScan.mockResolvedValue(WS);
    const path = `${WS.epics[0].path}/T0001-test`;
    await createTestStore().dispatch(refreshWorkspaceSummary([path]));
    expect(mockScan).toHaveBeenCalledWith([path]);
  });

  it("returns null and sets error on scan failure", async () => {
    mockScan.mockRejectedValue(new Error("scan failed"));
    const store = createTestStore();

    const result = await store.dispatch(refreshWorkspaceSummary());

    expect(result.type).toBe("workspace/refreshSummary/fulfilled");
    const state = store.getState() as RootState;
    expect(state.uiPrefs.workspaceError).toBeTruthy();
    expect(state.uiPrefs.workspaceError).toContain("scan failed");
  });
});

const epic = WS.epics[0];
const task1 = makeTaskSummary({ id: "T0001", path: `${epic.path}/T0001-a` });
const task2 = makeTaskSummary({ id: "T0002", path: `${epic.path}/T0002-b` });
const otherEpic = { ...epic, id: "E0002", path: "/ws/epics/E0002-other" };
const initial = { ...WS, epics: [{ ...epic, tasks: [task1, task2] }, otherEpic] };
const editPaths = [`${task1.path}/checklist.md`];
const taskPatched = { ...task1, progressPercent: 75 };

function patch(changes: Partial<WorkspaceSummaryPatch> = {}): WorkspaceSummaryPatch {
  return {
    root: WS.root,
    epics: [],
    tasks: [],
    removedEpicPaths: [],
    removedTaskPaths: [],
    epicOrder: null,
    taskOrders: {},
    repos: null,
    historicalTaskPaths: null,
    ...changes,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function selectedStore() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(initial));
  return store;
}

const watch = () => refreshWatchedWorkspaceSummary({ root: WS.root, paths: editPaths });

describe("incremental workspace watcher refresh", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockReadDir.mockResolvedValue([]);
  });

  it("routes an edit to the patch command and preserves unaffected references", async () => {
    mockPatch.mockResolvedValue(patch({ tasks: [taskPatched] }));
    const store = selectedStore();
    await store.dispatch(watch());
    expect(mockPatch).toHaveBeenCalledWith(WS.root, editPaths);
    expect(mockScan).not.toHaveBeenCalled();
    const summary = store.getState().workspace.summary!;
    expect(summary.epics[0].tasks[0]).toBe(taskPatched);
    expect(summary.epics[0].tasks[1]).toBe(task2);
    expect(summary.epics[1]).toBe(otherEpic);
  });

  it("applies task and epic additions and removals in native order", async () => {
    const replacement = { ...task1, path: `${epic.path}/T0001-renamed` };
    const addedEpic = { ...otherEpic, path: "/ws/epics/E0003-new", id: "E0003" };
    mockPatch.mockResolvedValue(
      patch({
        epics: [addedEpic],
        tasks: [replacement],
        removedEpicPaths: [otherEpic.path],
        removedTaskPaths: [task1.path],
        epicOrder: [epic.path, addedEpic.path],
        taskOrders: { [epic.path]: [replacement.path, task2.path], [addedEpic.path]: [] },
      }),
    );
    const store = selectedStore();
    await store.dispatch(watch());
    const summary = store.getState().workspace.summary!;
    expect(summary.epics.map((item) => item.path)).toEqual([epic.path, addedEpic.path]);
    expect(summary.epics[0].tasks).toEqual([replacement, task2]);
    expect(summary.epics[0].tasks[1]).toBe(task2);
  });

  it.each([null, patch({ epicOrder: ["/ws/epics/E0003-missing"] })])(
    "falls back to a full scan for an ambiguous or incomplete patch",
    async (response) => {
      mockPatch.mockResolvedValue(response);
      mockScan.mockResolvedValue(WS);
      const store = selectedStore();
      await store.dispatch(watch());
      expect(mockScan).toHaveBeenCalledTimes(1);
      expect(store.getState().workspace.summary).toEqual(WS);
    },
  );

  it("publishes a slow full scan before its following patch", async () => {
    const full = deferred<typeof initial>();
    mockScan.mockReturnValue(full.promise);
    mockPatch.mockResolvedValue(patch({ tasks: [taskPatched] }));
    const store = selectedStore();
    const first = store.dispatch(refreshWorkspaceSummary());
    const second = store.dispatch(watch());
    expect(mockPatch).not.toHaveBeenCalled();
    full.resolve(initial);
    await Promise.all([first, second]);
    expect(store.getState().workspace.summary?.epics[0].tasks[0]).toBe(taskPatched);
  });

  it("does not let a slow patch overwrite a later full refresh", async () => {
    const pending = deferred<WorkspaceSummaryPatch>();
    mockPatch.mockReturnValue(pending.promise);
    const later = { ...task1, progressPercent: 100 };
    const full = { ...initial, epics: [{ ...epic, tasks: [later, task2] }, otherEpic] };
    mockScan.mockResolvedValue(full);
    const store = selectedStore();
    const first = store.dispatch(watch());
    const second = store.dispatch(refreshWorkspaceSummary());
    expect(mockScan).not.toHaveBeenCalled();
    pending.resolve(patch({ tasks: [taskPatched] }));
    await Promise.all([first, second]);
    expect(store.getState().workspace.summary?.epics[0].tasks[0]).toBe(later);
  });

  it("discards a patch that finishes after the workspace selection changes", async () => {
    const pending = deferred<WorkspaceSummaryPatch>();
    mockPatch.mockReturnValue(pending.promise);
    const store = selectedStore();
    const first = store.dispatch(watch());
    await store.dispatch(hydrateSelectedWorkspace({ ...WS, root: "/elsewhere" }));
    pending.resolve(patch({ tasks: [taskPatched] }));
    await first;
    expect(mockScan).not.toHaveBeenCalled();
    expect(store.getState().workspace.summary?.root).toBe("/elsewhere");
  });
});
