import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/workspace";
import {
  hydrateSelectedWorkspace,
  syncDirectoryOpenState,
} from "../features/workspace/state/workspaceThunks";
import {
  initializeSourcesVisit,
  loadSourceDirectory,
  toggleSourceDirectory,
  refreshSources,
} from "../features/workspace/state/sourceBrowserThunks";
import { createEntry, deleteEntry } from "../app/commands/fileEntryThunks";
import {
  createEntryRequestSet,
  deleteEntryRequestSet,
} from "../features/workspace/state/modalSlice";
import { sourceBrowserSlice } from "../features/workspace/state/sourceBrowserSlice";
import { startFileWatcherListener } from "../app/events/fileWatcher";
import type { FileTreeEntry, WorkspaceSummaryPatch } from "../types";

const { handlers } = vi.hoisted(() => ({
  handlers: new Map<string, (event: { payload: { path: string; kind: string } }) => void>(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name, callback) => {
    handlers.set(name, callback);
    return () => {
      handlers.delete(name);
    };
  }),
}));
const checkout = "/repos/app";
const entry = (path: string): FileTreeEntry => ({
  path,
  name: path.split("/").pop()!,
  isDirectory: false,
  isFile: true,
});
let files: Map<string, string>;
let summary = makeWorkspaceSummary();
let historicalTaskPaths: Record<string, string> = {};
const associationsPath = "/ws/.pivan/task-id-associations.json";
let stop: (() => void) | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
  vi.stubEnv("VITE_PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP", "1");
  handlers.clear();
  files = new Map([
    ["/ws/README.md", "original"],
    [checkout + "/keep.txt", "untouched"],
  ]);
  summary = makeWorkspaceSummary();
  historicalTaskPaths = {};
  vi.mocked(invoke)
    .mockReset()
    .mockImplementation(async (command, args) => {
      const input = args as Record<string, unknown>;
      if (command === "scan_current_workspace") return summary;
      if (command === "refresh_workspace_summary_paths") {
        expect(args).toEqual({ workspaceRoot: "/ws", paths: [associationsPath] });
        return {
          root: "/ws",
          epics: [],
          tasks: [],
          removedEpicPaths: [],
          removedTaskPaths: [],
          epicOrder: null,
          taskOrders: {},
          repos: null,
          historicalTaskPaths,
        } satisfies WorkspaceSummaryPatch;
      }
      if (command === "read_workspace_directory")
        return [...files.keys()].filter((p) => p.startsWith(String(input.path) + "/")).map(entry);
      if (command === "read_workspace_file") return files.get(String(input.path));
      if (command === "request_ci_monitor_run") return undefined;
      if (command === "source_browser") {
        const request = input.request as Record<string, unknown>;
        if (request.operation === "catalog")
          return [{ path: checkout, repository: "app", name: "app", kind: "primary" }];
        if (
          request.checkout !== checkout ||
          !(request.path === checkout || String(request.path).startsWith(checkout + "/"))
        )
          throw new Error("foreign checkout/path");
        if (request.operation === "list")
          return [...files.keys()].filter((p) => p.startsWith(checkout + "/")).map(entry);
        if (request.operation === "read") return files.get(String(request.path));
        if (request.operation === "create") {
          const path = `${request.path}/${request.name}`;
          files.set(path, "");
          return path;
        }
        if (request.operation === "delete") {
          files.delete(String(request.path));
          return undefined;
        }
      }
      throw new Error(`Unexpected native command: ${command}`);
    });
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("protects connected browse, mutation/cancel, watcher facts and workspace-generation outcomes", async () => {
  const store = createTestStore();
  await store.dispatch(hydrateSelectedWorkspace(summary));
  await store.dispatch(syncDirectoryOpenState({ path: "/ws", isOpen: true }));
  await store.dispatch(initializeSourcesVisit());
  store.dispatch(
    sourceBrowserSlice.actions.expansionChanged({ path: "pivan:repository:app", open: true }),
  );
  await store.dispatch(toggleSourceDirectory({ path: checkout, open: true }));
  expect(store.getState().sourceBrowser.entries[checkout]).toEqual([entry(checkout + "/keep.txt")]);
  const workspaceEntries = store.getState().workspace.directoryEntries;
  store.dispatch(
    createEntryRequestSet({
      parentPath: checkout,
      kind: "txt",
      value: "new",
      sourceCheckout: checkout,
    }),
  );
  await store.dispatch(createEntry());
  expect(files.get(checkout + "/keep.txt")).toBe("untouched");
  expect(store.getState().sourceBrowser.selected).toBe(checkout + "/new.txt");
  expect(store.getState().workspace.directoryEntries).toBe(workspaceEntries);
  store.dispatch(
    deleteEntryRequestSet({
      parentPath: checkout,
      targetPath: checkout + "/new.txt",
      kind: "file",
      sourceCheckout: checkout,
    }),
  );
  store.dispatch(deleteEntryRequestSet(null));
  await store.dispatch(deleteEntry());
  expect(files.has(checkout + "/new.txt")).toBe(true);
  expect(Object.values(store.getState().tabs.byId)).toHaveLength(1);
  await store.dispatch(loadSourceDirectory({ path: "/foreign", checkout: "/foreign" }));
  expect(store.getState().sourceBrowser.errors["/foreign"]).toContain("foreign checkout/path");
  expect(store.getState().sourceBrowser.catalog.map((c) => c.path)).toEqual([checkout]);

  stop = await startFileWatcherListener(store.dispatch, store.getState);
  const before = store.getState();
  historicalTaskPaths = { "epics/E0001-example/T001-old": "epics/E0001-example/T0001-old" };
  handlers.get("file-changed")!({ payload: { path: associationsPath, kind: "modified" } });
  await vi.advanceTimersByTimeAsync(300);
  expect(store.getState().workspace.summary?.historicalTaskPaths).toEqual(historicalTaskPaths);
  expect(store.getState().workspace.summary?.currentUser).toBe(
    before.workspace.summary?.currentUser,
  );
  expect(store.getState().selection).toEqual(before.selection);
  expect(store.getState().tabs.activeTabId).toBe(before.tabs.activeTabId);
  expect(store.getState().sourceBrowser).toBe(before.sourceBrowser);
  expect(store.getState().uiPrefs.cockpitVisible).toBe(before.uiPrefs.cockpitVisible);
  expect(store.getState().harness.liveCockpitSessionId).toBe(before.harness.liveCockpitSessionId);
  const sourceReads = vi.mocked(invoke).mock.calls.filter(([c]) => c === "source_browser").length;
  handlers.get("file-changed")!({ payload: { path: checkout + "/keep.txt", kind: "modified" } });
  await vi.advanceTimersByTimeAsync(300);
  expect(vi.mocked(invoke).mock.calls.filter(([c]) => c === "source_browser")).toHaveLength(
    sourceReads,
  );
  await store.dispatch(toggleSourceDirectory({ path: "pivan:repository:app", open: false }));
  await store.dispatch(refreshSources());
  expect(store.getState().sourceBrowser.entries[checkout]).toContainEqual(
    entry(checkout + "/keep.txt"),
  );

  const publishedSummary = store.getState().workspace.summary;
  historicalTaskPaths = {};
  handlers.get("file-changed")!({ payload: { path: associationsPath, kind: "modified" } });
  stop();
  stop = undefined;
  await vi.advanceTimersByTimeAsync(2000);
  expect(store.getState().workspace.summary).toBe(publishedSummary);
  expect(
    vi.mocked(invoke).mock.calls.filter(([command]) => command === "request_ci_monitor_run"),
  ).toEqual([]);

  let resolveListing!: (entries: FileTreeEntry[]) => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveListing = resolve;
      }),
  );
  const pending = store.dispatch(loadSourceDirectory({ path: checkout, checkout }));
  await store.dispatch(hydrateSelectedWorkspace(makeWorkspaceSummary({ root: "/other" })));
  resolveListing([entry(checkout + "/late.txt")]);
  await pending;
  expect(store.getState().sourceBrowser).toMatchObject({
    workspaceRoot: "/other",
    catalog: [],
    entries: {},
    selected: null,
    requests: {},
  });
  expect(files.get(checkout + "/keep.txt")).toBe("untouched");
});
