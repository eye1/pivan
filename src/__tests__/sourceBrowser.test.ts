import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import * as service from "../services/sourceBrowser";
import { sourceBrowserSlice } from "../features/workspace/state/sourceBrowserSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import {
  SOURCES_ROOT,
  loadSourceDirectory,
  initializeSourcesVisit,
  refreshSources,
  toggleSourceDirectory,
} from "../features/workspace/state/sourceBrowserThunks";
import {
  openFile,
  refreshActiveTab,
  refreshOpenCleanTabsFromDisk,
  saveTabContent,
} from "../features/editor/commands";
import { tabEditorSnapshotCaptured } from "../features/editor/state/tabsSlice";
import {
  createEntryRequestSet,
  deleteEntryRequestSet,
} from "../features/workspace/state/modalSlice";
import { createEntry, deleteEntry } from "../app/commands/fileEntryThunks";
vi.mock("../services/sourceBrowser");
vi.mock("../services/workspace");
const checkout = "/configured repos/app";
const path = `${checkout}/file.txt`;
const catalog = [{ path: checkout, repository: "app", name: "app", kind: "primary" as const }];
const entries = [{ path, name: "file.txt", isDirectory: false, isFile: true }];
const actions = sourceBrowserSlice.actions;
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(service.readSourceCatalog).mockResolvedValue(catalog);
  vi.mocked(service.readSourceDirectory).mockResolvedValue(entries);
  vi.mocked(service.readSourceFile).mockResolvedValue("disk");
});
describe("on-demand Sources", () => {
  const loadWorkspace = (store: ReturnType<typeof createTestStore>, root = "/ws") =>
    store.dispatch(workspaceLoaded({ root, epics: [], repos: [] }));

  it("initializes only a valid workspace once, without deeper IO or changing nested intent", async () => {
    const store = createTestStore();
    await store.dispatch(initializeSourcesVisit());
    expect(service.readSourceCatalog).not.toHaveBeenCalled();
    expect(store.getState().sourceBrowser.initialVisitStarted).toBe(false);
    loadWorkspace(store);
    let finish!: (value: typeof catalog) => void;
    vi.mocked(service.readSourceCatalog).mockReturnValue(
      new Promise((resolve) => (finish = resolve)),
    );
    const pending = store.dispatch(initializeSourcesVisit());
    expect(store.getState().sourceBrowser).toMatchObject({
      initialVisitStarted: true,
      expanded: [],
    });
    await store.dispatch(initializeSourcesVisit());
    await store.dispatch(toggleSourceDirectory({ path: "pivan:repository:app", open: true }));
    expect(service.readSourceCatalog).toHaveBeenCalledTimes(1);
    await store.dispatch(toggleSourceDirectory({ path: "pivan:repository:app", open: false }));
    finish(catalog);
    await pending;
    loadWorkspace(store);
    await store.dispatch(initializeSourcesVisit());
    expect(store.getState().sourceBrowser.expanded).toEqual([]);
    expect(store.getState().sourceBrowser.catalog).toEqual(catalog);
    expect(service.readSourceCatalog).toHaveBeenCalledTimes(1);
    expect(service.readSourceDirectory).not.toHaveBeenCalled();
    expect(service.readSourceFile).not.toHaveBeenCalled();
  });

  it.each(["empty", "error"])(
    "does not automatically retry an %s catalog; explicit controls recover",
    async (result) => {
      const store = createTestStore();
      loadWorkspace(store);
      if (result === "error")
        vi.mocked(service.readSourceCatalog).mockRejectedValueOnce(new Error("access refused"));
      else vi.mocked(service.readSourceCatalog).mockResolvedValueOnce([]);
      await store.dispatch(initializeSourcesVisit());
      expect(store.getState().sourceBrowser.catalog).toEqual([]);
      expect(store.getState().sourceBrowser.expanded).toEqual([]);
      if (result === "error")
        expect(store.getState().sourceBrowser.errors[SOURCES_ROOT]).toContain("access refused");
      await store.dispatch(initializeSourcesVisit());
      expect(service.readSourceCatalog).toHaveBeenCalledTimes(1);
      await store.dispatch(refreshSources());
      expect(store.getState().sourceBrowser.catalog).toEqual(catalog);
      expect(store.getState().sourceBrowser.errors).toEqual({});
      await store.dispatch(refreshSources());
      expect(service.readSourceCatalog).toHaveBeenCalledTimes(3);
      expect(service.readSourceDirectory).not.toHaveBeenCalled();
      expect(service.readSourceFile).not.toHaveBeenCalled();
    },
  );

  it("resets the visit on a different workspace and rejects old catalog settlement", async () => {
    const store = createTestStore();
    loadWorkspace(store);
    let finish!: (value: typeof catalog) => void;
    vi.mocked(service.readSourceCatalog).mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve)),
    );
    const old = store.dispatch(initializeSourcesVisit());
    loadWorkspace(store, "/other");
    expect(store.getState().sourceBrowser.initialVisitStarted).toBe(false);
    expect(store.getState().sourceBrowser.expanded).toEqual([]);
    const nextCatalog = [{ ...catalog[0], repository: "next", path: "/repos/next" }];
    vi.mocked(service.readSourceCatalog).mockResolvedValueOnce(nextCatalog);
    await store.dispatch(initializeSourcesVisit());
    finish(catalog);
    await old;
    expect(store.getState().sourceBrowser).toMatchObject({
      workspaceRoot: "/other",
      initialVisitStarted: true,
      catalog: nextCatalog,
      expanded: [],
      requests: {},
    });
    expect(service.readSourceCatalog).toHaveBeenCalledTimes(2);
    expect(service.readSourceDirectory).not.toHaveBeenCalled();
  });
  it("does no IO until expansion, rereads re-expansion, and retains unchanged listings", async () => {
    const store = createTestStore();
    expect(service.readSourceCatalog).not.toHaveBeenCalled();
    loadWorkspace(store);
    await store.dispatch(initializeSourcesVisit());
    expect(service.readSourceDirectory).not.toHaveBeenCalled();
    await store.dispatch(toggleSourceDirectory({ path: checkout, open: true }));
    const reference = store.getState().sourceBrowser.entries[checkout];
    await store.dispatch(toggleSourceDirectory({ path: checkout, open: false }));
    await store.dispatch(toggleSourceDirectory({ path: checkout, open: true }));
    expect(service.readSourceDirectory).toHaveBeenCalledTimes(2);
    expect(store.getState().sourceBrowser.entries[checkout]).toBe(reference);
    expect(store.getState().workspace.directoryEntries).toEqual({});
  });
  it("deduplicates pending reads and settles errors; obsolete requests cannot overwrite state", async () => {
    const store = createTestStore();
    let finish!: (value: typeof entries) => void;
    vi.mocked(service.readSourceDirectory).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const pending = store.dispatch(loadSourceDirectory({ path: checkout, checkout }));
    await store.dispatch(loadSourceDirectory({ path: checkout, checkout }));
    expect(service.readSourceDirectory).toHaveBeenCalledTimes(1);
    store.dispatch(actions.entryRemoved(checkout));
    finish(entries);
    await pending;
    expect(store.getState().sourceBrowser.entries[checkout]).toBeUndefined();
    vi.mocked(service.readSourceDirectory).mockRejectedValue(new Error("permission denied"));
    await store.dispatch(loadSourceDirectory({ path: checkout, checkout }));
    expect(store.getState().sourceBrowser.requests).toEqual({});
    expect(store.getState().sourceBrowser.errors[checkout]).toContain("permission denied");
  });
  it("explicit refresh excludes collapsed ancestors and source churn actions cause zero reads", async () => {
    const store = createTestStore();
    loadWorkspace(store);
    await store.dispatch(initializeSourcesVisit());
    expect(store.getState().sourceBrowser.expanded).not.toContain(SOURCES_ROOT);
    store.dispatch(actions.expansionChanged({ path: checkout, open: true }));
    await store.dispatch(refreshSources());
    expect(service.readSourceDirectory).not.toHaveBeenCalled();
    store.dispatch(actions.expansionChanged({ path: "pivan:repository:app", open: true }));
    await store.dispatch(refreshSources());
    expect(service.readSourceDirectory).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 1000; i++)
      store.dispatch({
        type: "external/sourceFileChanged",
        payload: `${checkout}/node_modules/${i}`,
      });
    expect(service.readSourceDirectory).toHaveBeenCalledTimes(1);
  });
  it("refreshes only visible expanded descendants without a whole-tree sentinel", async () => {
    const store = createTestStore();
    loadWorkspace(store);
    await store.dispatch(initializeSourcesVisit());
    const child = `${checkout}/child`;
    const deep = `${child}/deep`;
    for (const path of ["pivan:repository:app", checkout, child, deep])
      store.dispatch(actions.expansionChanged({ path, open: true }));
    await store.dispatch(refreshSources());
    expect(vi.mocked(service.readSourceDirectory).mock.calls).toEqual([
      [checkout, checkout],
      [checkout, child],
      [checkout, deep],
    ]);
    vi.mocked(service.readSourceDirectory).mockClear();
    store.dispatch(actions.expansionChanged({ path: child, open: false }));
    await store.dispatch(refreshSources());
    expect(vi.mocked(service.readSourceDirectory).mock.calls).toEqual([[checkout, checkout]]);
    expect(store.getState().sourceBrowser.expanded).not.toContain(SOURCES_ROOT);
    await store.dispatch(toggleSourceDirectory({ path: SOURCES_ROOT, open: true }));
    expect(store.getState().sourceBrowser.expanded).not.toContain(SOURCES_ROOT);
    expect(service.readSourceCatalog).toHaveBeenCalledTimes(3);
  });
  it("revisits clean source text, preserves dirty buffers, routes save and excludes event refresh", async () => {
    const store = createTestStore();
    await store.dispatch(openFile({ path, source: "project", sourceCheckout: checkout }));
    const id = store.getState().tabs.activeTabId!;
    expect(store.getState().tabs.byId[id].isReadOnly).toBe(false);
    vi.mocked(service.readSourceFile).mockResolvedValue("changed");
    await store.dispatch(openFile({ path, source: "project", sourceCheckout: checkout }));
    expect(store.getState().tabs.byId[id].content).toBe("changed");
    store.dispatch(tabEditorSnapshotCaptured({ tabId: id, content: "dirty", viewState: null }));
    await store.dispatch(refreshActiveTab());
    await store.dispatch(openFile({ path, source: "project", sourceCheckout: checkout }));
    expect(store.getState().tabs.byId[id].content).toBe("dirty");
    await store.dispatch(saveTabContent({ tabId: id, path, content: "dirty" }));
    expect(service.writeSourceFile).toHaveBeenCalledWith(checkout, path, "dirty");
    vi.mocked(service.readSourceFile).mockClear();
    await store.dispatch(refreshOpenCleanTabsFromDisk(path));
    await store.dispatch(refreshOpenCleanTabsFromDisk());
    expect(service.readSourceFile).not.toHaveBeenCalled();
  });
  it("uses existing create/delete modal flow with source parent refresh and tab cleanup", async () => {
    const store = createTestStore();
    vi.mocked(service.createSourceEntry).mockResolvedValue(path);
    store.dispatch(
      createEntryRequestSet({
        parentPath: checkout,
        kind: "txt",
        value: "file",
        sourceCheckout: checkout,
      }),
    );
    await store.dispatch(createEntry());
    expect(service.createSourceEntry).toHaveBeenCalledWith(checkout, checkout, "file.txt", false);
    expect(store.getState().workspace.expandedPaths).toEqual([]);
    expect(Object.values(store.getState().tabs.byId)).toHaveLength(1);
    store.dispatch(
      deleteEntryRequestSet({
        parentPath: checkout,
        targetPath: path,
        kind: "file",
        sourceCheckout: checkout,
      }),
    );
    await store.dispatch(deleteEntry());
    expect(service.deleteSourceEntry).toHaveBeenCalledWith(checkout, path);
    expect(Object.values(store.getState().tabs.byId)).toHaveLength(0);
    expect(store.getState().sourceBrowser.selected).toBeNull();
  });
  it("retains image preview, system-app fallback and read-only task artifact semantics", async () => {
    const store = createTestStore();
    await store.dispatch(
      openFile({ path: `${checkout}/image.png`, source: "project", sourceCheckout: checkout }),
    );
    expect(service.readSourceFile).toHaveBeenCalledWith(checkout, `${checkout}/image.png`, true);
    expect(store.getState().tabs.byId[store.getState().tabs.activeTabId!].isReadOnly).toBe(true);
    await store.dispatch(
      openFile({ path: `${checkout}/archive.zip`, source: "project", sourceCheckout: checkout }),
    );
    expect(service.openSourceWithSystemApp).toHaveBeenCalledWith(
      checkout,
      `${checkout}/archive.zip`,
    );
    await store.dispatch(openFile({ path: "/workspace/plan.md", source: "task-artifact" }));
    expect(store.getState().tabs.byId[store.getState().tabs.activeTabId!].isReadOnly).toBe(true);
  });
});
