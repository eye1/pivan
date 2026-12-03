import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/workspace";
import { makeProjectFileTab } from "./factories/tab";
import { tabOpened } from "../features/editor/state/tabsSlice";
import {
  workspaceLoaded,
  directoryLoaded,
  expandedPathsSet,
} from "../features/workspace/state/workspaceSlice";
import {
  ensureDirectoryLoaded,
  refreshWorkspaceFiles,
  syncDirectoryOpenState,
} from "../features/workspace/state/workspaceThunks";
import {
  sidebarViewChanged,
  filesSubtabChanged,
  sidebarHiddenSet,
} from "../store/slices/uiPrefsSlice";
import { visibleScratchDirectories } from "../features/workspace/domain/visibleDirectories";
import { computeFileWatchRoutes } from "../features/workspace/domain/fileWatcherRoutes";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
beforeEach(() => vi.mocked(invoke).mockReset().mockResolvedValue([]));
const entry = (path: string, isDirectory = false) => ({
  path,
  name: path.split("/").pop()!,
  isDirectory,
  isFile: !isDirectory,
});
function fixture() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary()));
  store.dispatch(sidebarViewChanged("project"));
  store.dispatch(filesSubtabChanged("workspace"));
  store.dispatch(sidebarHiddenSet(false));
  store.dispatch(
    expandedPathsSet([
      "/ws/scratch.noindex",
      "/ws/scratch.noindex/a",
      "/ws/scratch.noindex/a/child",
      "/ws/scratch.noindex/b",
    ]),
  );
  return store;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("derives only visibly expanded scratch interests, without a shadow expansion owner", () => {
  const store = fixture();
  expect(visibleScratchDirectories(store.getState())).toEqual([
    "/ws/scratch.noindex",
    "/ws/scratch.noindex/a",
    "/ws/scratch.noindex/a/child",
    "/ws/scratch.noindex/b",
  ]);
  store.dispatch(
    expandedPathsSet([
      "/ws/scratch.noindex",
      "/ws/scratch.noindex/a/child",
      "/ws/scratch.noindex/b",
    ]),
  );
  expect(visibleScratchDirectories(store.getState())).toEqual([
    "/ws/scratch.noindex",
    "/ws/scratch.noindex/b",
  ]);
  store.dispatch(sidebarHiddenSet(true));
  expect(visibleScratchDirectories(store.getState())).toEqual([]);
  store.dispatch(sidebarHiddenSet(false));
  store.dispatch(filesSubtabChanged("sources"));
  expect(visibleScratchDirectories(store.getState())).toEqual([]);
});

it("refreshes root and visible listings, prunes vanished subtrees and preserves surviving navigation", async () => {
  const store = fixture();
  store.dispatch(tabOpened(makeProjectFileTab()));
  store.dispatch(directoryLoaded({ path: "/ws", entries: [entry("/ws/scratch.noindex", true)] }));
  store.dispatch(
    directoryLoaded({
      path: "/ws/scratch.noindex",
      entries: [entry("/ws/scratch.noindex/a", true), entry("/ws/scratch.noindex/b", true)],
    }),
  );
  store.dispatch(
    directoryLoaded({
      path: "/ws/scratch.noindex/a",
      entries: [entry("/ws/scratch.noindex/a/child", true)],
    }),
  );
  const tabs = store.getState().tabs;
  const selection = store.getState().selection;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command !== "read_workspace_directory") return null;
    const path = (args as { path: string }).path;
    return path === "/ws"
      ? [entry("/ws/scratch.noindex", true)]
      : path === "/ws/scratch.noindex"
        ? [entry("/ws/scratch.noindex/b", true)]
        : [];
  });
  await store.dispatch(refreshWorkspaceFiles());
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter((call) => call[0] === "read_workspace_directory")
      .map((call) => call[1]),
  ).toEqual([
    { path: "/ws", physicalOnly: true },
    { path: "/ws/scratch.noindex", physicalOnly: true },
    { path: "/ws/scratch.noindex/b", physicalOnly: true },
  ]);
  expect(store.getState().workspace.directoryEntries["/ws/scratch.noindex/a"]).toBeUndefined();
  expect(store.getState().workspace.expandedPaths).toEqual([
    "/ws/scratch.noindex",
    "/ws/scratch.noindex/b",
  ]);
  expect(store.getState().tabs).toBe(tabs);
  expect(store.getState().selection).toBe(selection);
  expect(store.getState().workspace.loadingDirectories).toEqual([]);
});

it("bounds 1,000 overlapping refreshes to one active read plus a final dirty follow-up", async () => {
  const store = fixture();
  const first = deferred<ReturnType<typeof entry>[]>();
  vi.mocked(invoke)
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValue([entry("/ws/scratch.noindex/a/final")]);
  const active = store.dispatch(
    ensureDirectoryLoaded({ path: "/ws/scratch.noindex/a", forceRefresh: true }),
  );
  const burst = Array.from({ length: 1000 }, () =>
    store.dispatch(ensureDirectoryLoaded({ path: "/ws/scratch.noindex/a", forceRefresh: true })),
  );
  expect(invoke).toHaveBeenCalledTimes(1);
  first.resolve([entry("/ws/scratch.noindex/a/stale")]);
  await Promise.all([active, ...burst]);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(store.getState().workspace.directoryEntries["/ws/scratch.noindex/a"]).toEqual([
    entry("/ws/scratch.noindex/a/final"),
  ]);
});

it("makes progress under continuing dirty reads and does not block independent directories", async () => {
  const store = fixture();
  const first = deferred<ReturnType<typeof entry>[]>();
  const second = deferred<ReturnType<typeof entry>[]>();
  vi.mocked(invoke)
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => second.promise)
    .mockResolvedValue([]);
  const active = store.dispatch(
    ensureDirectoryLoaded({ path: "/ws/scratch.noindex/a", forceRefresh: true }),
  );
  const dirty = store.dispatch(
    ensureDirectoryLoaded({ path: "/ws/scratch.noindex/a", forceRefresh: true }),
  );
  first.resolve([entry("/ws/scratch.noindex/a/progress")]);
  await Promise.resolve();
  await Promise.resolve();
  expect(store.getState().workspace.directoryEntries["/ws/scratch.noindex/a"]).toEqual([
    entry("/ws/scratch.noindex/a/progress"),
  ]);
  await store.dispatch(
    ensureDirectoryLoaded({ path: "/ws/scratch.noindex/b", forceRefresh: true }),
  );
  const final = store.dispatch(
    ensureDirectoryLoaded({ path: "/ws/scratch.noindex/a", forceRefresh: true }),
  );
  second.resolve([]);
  await Promise.all([active, dirty, final]);
  expect(invoke).toHaveBeenCalledTimes(4);
});

it("rejects delayed old-root A/B/A results and hidden browsing results", async () => {
  const store = fixture();
  const pending = deferred<ReturnType<typeof entry>[]>();
  vi.mocked(invoke).mockImplementationOnce(() => pending.promise);
  const active = store.dispatch(
    ensureDirectoryLoaded({ path: "/ws/scratch.noindex/a", forceRefresh: true, visibleOnly: true }),
  );
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
  store.dispatch(workspaceLoaded(makeWorkspaceSummary()));
  pending.resolve([entry("/ws/scratch.noindex/a/stale")]);
  await active;
  expect(store.getState().workspace.directoryEntries["/ws/scratch.noindex/a"]).toBeUndefined();
  store.dispatch(expandedPathsSet(["/ws/scratch.noindex", "/ws/scratch.noindex/a"]));
  const hidden = deferred<ReturnType<typeof entry>[]>();
  vi.mocked(invoke).mockImplementationOnce(() => hidden.promise);
  const read = store.dispatch(
    ensureDirectoryLoaded({ path: "/ws/scratch.noindex/a", forceRefresh: true, visibleOnly: true }),
  );
  store.dispatch(sidebarHiddenSet(true));
  hidden.resolve([entry("/ws/scratch.noindex/a/stale")]);
  await read;
  expect(store.getState().workspace.directoryEntries["/ws/scratch.noindex/a"]).toBeUndefined();
  expect(store.getState().workspace.loadingDirectories).toEqual([]);
});

it("retires already-started observation reads and allows a replacement's final read", async () => {
  const store = fixture();
  const first = deferred<ReturnType<typeof entry>[]>();
  vi.mocked(invoke)
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValue([entry("/ws/scratch.noindex/a/new-owner")]);
  const oldOwner = new AbortController();
  const active = store.dispatch(
    ensureDirectoryLoaded({
      path: "/ws/scratch.noindex/a",
      forceRefresh: true,
      visibleOnly: true,
      observationSignal: oldOwner.signal,
    }),
  );
  oldOwner.abort();
  first.resolve([entry("/ws/scratch.noindex/a/obsolete")]);
  await active;
  expect(store.getState().workspace.directoryEntries["/ws/scratch.noindex/a"]).toBeUndefined();
  await store.dispatch(
    ensureDirectoryLoaded({
      path: "/ws/scratch.noindex/a",
      forceRefresh: true,
      visibleOnly: true,
      observationSignal: new AbortController().signal,
    }),
  );
  expect(store.getState().workspace.directoryEntries["/ws/scratch.noindex/a"]).toEqual([
    entry("/ws/scratch.noindex/a/new-owner"),
  ]);
});

it("recovers a vanished directory through its surviving parent without stale children", async () => {
  const store = fixture();
  store.dispatch(
    directoryLoaded({
      path: "/ws/scratch.noindex",
      entries: [entry("/ws/scratch.noindex/a", true)],
    }),
  );
  store.dispatch(
    directoryLoaded({
      path: "/ws/scratch.noindex/a",
      entries: [entry("/ws/scratch.noindex/a/old")],
    }),
  );
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "workspace_directory_missing") return true;
    if (command !== "read_workspace_directory") return null;
    if ((args as { path: string }).path === "/ws/scratch.noindex/a") throw new Error("disappeared");
    return [];
  });
  await store.dispatch(
    ensureDirectoryLoaded({ path: "/ws/scratch.noindex/a", forceRefresh: true }),
  );
  expect(store.getState().workspace.directoryEntries["/ws/scratch.noindex/a"]).toBeUndefined();
  expect(store.getState().workspace.expandedPaths).not.toContain("/ws/scratch.noindex/a");
  expect(store.getState().workspace.directoryEntries["/ws/scratch.noindex"]).toEqual([]);
  expect(store.getState().workspace.loadingDirectories).toEqual([]);
});

it("uses a replacement observation lifetime when recovering a shared failed read", async () => {
  const store = fixture();
  store.dispatch(
    directoryLoaded({
      path: "/ws/scratch.noindex",
      entries: [entry("/ws/scratch.noindex/a", true)],
    }),
  );
  const first = deferred<void>();
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "workspace_directory_missing") return true;
    if (command !== "read_workspace_directory") return null;
    if ((args as { path: string }).path === "/ws/scratch.noindex/a") {
      await first.promise;
      throw new Error("removed during read");
    }
    return [];
  });
  const oldOwner = new AbortController();
  const active = store.dispatch(
    ensureDirectoryLoaded({
      path: "/ws/scratch.noindex/a",
      forceRefresh: true,
      visibleOnly: true,
      observationSignal: oldOwner.signal,
    }),
  );
  oldOwner.abort();
  const replacement = store.dispatch(
    ensureDirectoryLoaded({
      path: "/ws/scratch.noindex/a",
      forceRefresh: true,
      visibleOnly: true,
      observationSignal: new AbortController().signal,
    }),
  );
  first.resolve();
  await Promise.all([active, replacement]);
  expect(store.getState().workspace.directoryEntries["/ws/scratch.noindex"]).toEqual([]);
  expect(store.getState().workspace.expandedPaths).not.toContain("/ws/scratch.noindex/a");
});

it("does not lose a fresh request in the settling read's microtask gap", async () => {
  const store = fixture();
  vi.mocked(invoke)
    .mockResolvedValueOnce([entry("/ws/scratch.noindex/a/old")])
    .mockResolvedValue([entry("/ws/scratch.noindex/a/new")]);
  let scheduled = false;
  let followup: Promise<unknown> | undefined;
  const unsubscribe = store.subscribe(() => {
    if (!scheduled && store.getState().workspace.directoryEntries["/ws/scratch.noindex/a"]) {
      scheduled = true;
      queueMicrotask(() => {
        followup = store.dispatch(
          ensureDirectoryLoaded({ path: "/ws/scratch.noindex/a", forceRefresh: true }),
        );
      });
    }
  });
  await store.dispatch(
    ensureDirectoryLoaded({ path: "/ws/scratch.noindex/a", forceRefresh: true }),
  );
  await followup;
  unsubscribe();
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(store.getState().workspace.directoryEntries["/ws/scratch.noindex/a"]).toEqual([
    entry("/ws/scratch.noindex/a/new"),
  ]);
});

it("deduplicates concurrent manual batches and keeps busy across silent-read follow-up", async () => {
  const store = fixture();
  store.dispatch(expandedPathsSet([]));
  const first = deferred<ReturnType<typeof entry>[]>();
  vi.mocked(invoke)
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValue([]);
  const background = store.dispatch(
    ensureDirectoryLoaded({ path: "/ws", forceRefresh: true, silent: true }),
  );
  const manual = store.dispatch(refreshWorkspaceFiles());
  await store.dispatch(refreshWorkspaceFiles());
  expect(store.getState().workspace.filesRefreshing).toBe(true);
  expect(invoke).toHaveBeenCalledTimes(1);
  first.resolve([]);
  await Promise.all([background, manual]);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(store.getState().workspace.filesRefreshing).toBe(false);
});

it("freshly reads cached scratch re-expansion and leaves a truthful recoverable error", async () => {
  const store = fixture();
  store.dispatch(
    directoryLoaded({
      path: "/ws/scratch.noindex/a",
      entries: [entry("/ws/scratch.noindex/a/old")],
    }),
  );
  await store.dispatch(syncDirectoryOpenState({ path: "/ws/scratch.noindex/a", isOpen: false }));
  vi.mocked(invoke).mockRejectedValueOnce(new Error("alias refused"));
  await store.dispatch(syncDirectoryOpenState({ path: "/ws/scratch.noindex/a", isOpen: true }));
  expect(invoke).toHaveBeenCalledWith("read_workspace_directory", {
    path: "/ws/scratch.noindex/a",
    physicalOnly: true,
  });
  expect(store.getState().uiPrefs.workspaceError).toContain("alias refused");
  expect(store.getState().workspace.loadingDirectories).toEqual([]);
});

it("routes scratch topology only to visible listings, never summary/Git/harness work", () => {
  const store = fixture();
  const event = {
    kind: "directory-changed",
    path: "/ws/scratch.noindex/a",
    subKind: "modified",
  } as const;
  expect(computeFileWatchRoutes(event, store.getState())).toEqual({
    refreshTabs: null,
    refreshWorkspaceSummary: false,
    refreshGitData: false,
    refreshDiffPath: null,
    reloadDirectory: "/ws/scratch.noindex/a",
    requestLocalHarnessCheck: false,
  });
  expect(
    computeFileWatchRoutes({ ...event, subKind: "deleted" }, store.getState()).reloadDirectory,
  ).toBe("/ws/scratch.noindex");
  store.dispatch(sidebarHiddenSet(true));
  expect(computeFileWatchRoutes(event, store.getState()).reloadDirectory).toBeNull();
});
