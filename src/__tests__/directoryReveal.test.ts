import { beforeEach, describe, expect, it, vi } from "vitest";
import { revealDirectoryInFileBrowser } from "../features/workspace";
import { sourceBrowserSlice } from "../features/workspace/state/sourceBrowserSlice";
import {
  workspaceLoaded,
  summaryRefreshed,
  directoryExpandedStateSynced,
} from "../features/workspace/state/workspaceSlice";
import {
  filesSubtabChanged,
  sidebarHiddenSet,
  sidebarViewChanged,
} from "../store/slices/uiPrefsSlice";
import * as sourceService from "../services/sourceBrowser";
import * as workspaceService from "../services/workspace";
import * as gitService from "../services/git";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/index";
import { resourceCheckout, resourceGit } from "./factories/taskResources";
import type { FileTreeEntry } from "../types";

vi.mock("../services/sourceBrowser");
vi.mock("../services/workspace");
vi.mock("../services/git");
const checkout = resourceCheckout();
const primary = resourceCheckout("app", "primary");
const scratch = "/ws/scratch.noindex/E0001/T0001";
const file = (path: string, directory = true): FileTreeEntry => ({
  name: path.slice(path.lastIndexOf("/") + 1),
  path,
  isDirectory: directory,
  isFile: !directory,
});
const listings: Record<string, FileTreeEntry[]> = {
  "/ws": [file("/ws/scratch.noindex")],
  "/ws/scratch.noindex": [file("/ws/scratch.noindex/E0001")],
  "/ws/scratch.noindex/E0001": [file(scratch)],
  [scratch]: [file(`${scratch}/log.txt`, false)],
};
const setup = () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary()));
  store.dispatch(sidebarHiddenSet(true));
  return store;
};
const sourceArgs = {
  workspaceRoot: "/ws",
  path: checkout.path,
  source: checkout,
  branch: "task/feature",
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(sourceService.readSourceCatalog).mockResolvedValue([checkout, primary]);
  vi.mocked(sourceService.readSourceDirectory).mockResolvedValue([file(`${checkout.path}/src`)]);
  vi.mocked(gitService.listAllGitChanges).mockResolvedValue([resourceGit(checkout)]);
  vi.mocked(workspaceService.readWorkspaceDirectory).mockImplementation(async (path) => {
    if (!(path in listings)) throw new Error("Directory missing");
    return listings[path];
  });
});
const preserved = (store: ReturnType<typeof setup>) => ({
  selection: store.getState().selection,
  tabs: store.getState().tabs,
  sessions: store.getState().sessions,
  harness: store.getState().harness,
  panel: store.getState().uiPrefs.activeCockpitRailPanel,
});

describe("connected explicit directory reveal", () => {
  it.each(["primary", "worktree"] as const)(
    "revalidates and reveals a %s in visible Sources with expanded direct contents, no context retarget",
    async (kind) => {
      const store = setup();
      const context = preserved(store);
      const source = kind === "primary" ? primary : checkout;
      await store
        .dispatch(revealDirectoryInFileBrowser({ ...sourceArgs, path: source.path, source }))
        .unwrap();
      expect(store.getState().uiPrefs).toMatchObject({
        sidebarHidden: false,
        sidebarView: "project",
        filesSubtab: "sources",
      });
      expect(store.getState().sourceBrowser).toMatchObject({
        selected: source.path,
        initialVisitStarted: true,
        catalogLoaded: true,
        expanded: ["pivan:repository:app", source.path],
      });
      expect(store.getState().sourceBrowser.entries[source.path]).toHaveLength(1);
      expect(sourceService.readSourceDirectory).toHaveBeenCalledWith(source.path, source.path);
      expect(gitService.listAllGitChanges).toHaveBeenCalledTimes(kind === "primary" ? 0 : 1);
      expect(workspaceService.readWorkspaceDirectory).not.toHaveBeenCalled();
      expect(preserved(store)).toEqual(context);
    },
  );
  it("revalidates every scratch ancestor/target and opens Workspace without files, creation or source reads", async () => {
    const store = setup();
    store.dispatch(filesSubtabChanged("sources"));
    const context = preserved(store);
    await store
      .dispatch(revealDirectoryInFileBrowser({ workspaceRoot: "/ws", path: scratch }))
      .unwrap();
    expect(store.getState().uiPrefs).toMatchObject({
      sidebarHidden: false,
      sidebarView: "project",
      filesSubtab: "workspace",
    });
    expect(store.getState().workspace.expandedPaths).toEqual([
      "/ws/scratch.noindex",
      "/ws/scratch.noindex/E0001",
      scratch,
    ]);
    expect(store.getState().workspace.projectSelectedPath).toBe(scratch);
    expect(store.getState().workspace.directoryEntries).toEqual(listings);
    expect(sourceService.readSourceCatalog).not.toHaveBeenCalled();
    expect(preserved(store)).toEqual(context);
  });
  it.each([
    ["Artifacts", "/ws/artifacts/E0001/T0001"],
    ["Content", "/ws/epics/E0001-test/T0001-test/content"],
  ])(
    "revalidates the %s ancestor chain and rejects unreadable, deleted and alias targets atomically",
    async (_role, path) => {
      const parts = path.split("/").filter(Boolean);
      const ancestors = parts.map((_, index) => `/${parts.slice(0, index + 1).join("/")}`);
      const localListings = Object.fromEntries(
        ancestors.map((ancestor, index) => [
          ancestor,
          index + 1 < ancestors.length ? [file(ancestors[index + 1])] : [],
        ]),
      );
      for (const failure of [null, "unreadable", "deleted", "alias", "file"] as const) {
        const store = setup();
        const context = preserved(store);
        vi.mocked(workspaceService.readWorkspaceDirectory).mockImplementation(async (requested) => {
          if (requested === path && (failure === "unreadable" || failure === "deleted"))
            throw new Error(failure);
          if (requested === ancestors[ancestors.length - 2] && failure === "alias") return [];
          if (requested === ancestors[ancestors.length - 2] && failure === "file")
            return [file(path, false)];
          return localListings[requested];
        });
        const result = store
          .dispatch(revealDirectoryInFileBrowser({ workspaceRoot: "/ws", path }))
          .unwrap();
        if (failure) {
          await expect(result).rejects.toBeDefined();
          expect(store.getState().workspace.directoryEntries).toEqual({});
          expect(store.getState().workspace.projectSelectedPath).toBeNull();
          expect(store.getState().uiPrefs.sidebarHidden).toBe(true);
        } else {
          await result;
          expect(store.getState().workspace.projectSelectedPath).toBe(path);
          expect(store.getState().workspace.expandedPaths).toEqual(ancestors.slice(1));
          expect(store.getState().workspace.directoryEntries).toEqual(localListings);
          expect(store.getState().uiPrefs.filesSubtab).toBe("workspace");
        }
        expect(preserved(store)).toEqual(context);
        expect(sourceService.readSourceCatalog).not.toHaveBeenCalled();
        expect(workspaceService.createWorkspaceDirectory).not.toHaveBeenCalled();
      }
    },
  );
  it.each(["catalog", "list", "branch", "conflict", "deleted"])(
    "does not navigate after %s failure or changed admission",
    async (failure) => {
      const store = setup();
      if (failure === "catalog")
        vi.mocked(sourceService.readSourceCatalog).mockRejectedValueOnce(
          new Error("Catalog denied"),
        );
      if (failure === "list")
        vi.mocked(sourceService.readSourceDirectory).mockRejectedValueOnce(
          new Error("Symlink escaped"),
        );
      if (failure === "branch")
        vi.mocked(gitService.listAllGitChanges).mockResolvedValueOnce([
          resourceGit(checkout, { branch: "other" }),
        ]);
      if (failure === "conflict")
        vi.mocked(sourceService.readSourceCatalog).mockResolvedValueOnce([
          checkout,
          { ...checkout, repository: "foreign" },
        ]);
      if (failure === "deleted")
        vi.mocked(sourceService.readSourceCatalog).mockResolvedValueOnce([primary]);
      await expect(
        store.dispatch(revealDirectoryInFileBrowser(sourceArgs)).unwrap(),
      ).rejects.toBeDefined();
      expect(store.getState().uiPrefs.sidebarHidden).toBe(true);
      expect(store.getState().sourceBrowser.selected).toBeNull();
      expect(store.getState().sourceBrowser.expanded).toEqual([]);
    },
  );
  it.each([
    "/ws-other/scratch.noindex/x",
    "/ws/scratch.noindex/../foreign",
    "/ws/scratch.noindex//x",
    "/ws/scratch.noindex/missing",
  ])("rejects invalid/missing Workspace target %s", async (path) => {
    const store = setup();
    await expect(
      store.dispatch(revealDirectoryInFileBrowser({ workspaceRoot: "/ws", path })).unwrap(),
    ).rejects.toBeDefined();
    expect(store.getState().workspace.projectSelectedPath).toBeNull();
    expect(store.getState().workspace.directoryEntries).toEqual({});
    expect(store.getState().uiPrefs.sidebarHidden).toBe(true);
  });
  it("rejects a target absent from its parent even if its alias can be read", async () => {
    const store = setup();
    vi.mocked(workspaceService.readWorkspaceDirectory).mockResolvedValue([]);
    await expect(
      store
        .dispatch(revealDirectoryInFileBrowser({ workspaceRoot: "/ws", path: scratch }))
        .unwrap(),
    ).rejects.toMatchObject({ message: expect.stringContaining("not a browsable") });
    expect(store.getState().workspace.projectSelectedPath).toBeNull();
  });
  it.each([
    "workspace",
    "workspace-aba",
    "summary",
    "subtab",
    "sidebar",
    "source-collapse",
    "workspace-collapse",
    "abort",
  ])("rejects late source reveal after %s intent/identity change", async (change) => {
    const store = setup();
    let finish!: (entries: FileTreeEntry[]) => void;
    vi.mocked(sourceService.readSourceDirectory).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    if (change === "source-collapse")
      store.dispatch(
        sourceBrowserSlice.actions.expansionChanged({ path: "pivan:repository:app", open: true }),
      );
    const pending = store.dispatch(revealDirectoryInFileBrowser(sourceArgs));
    await vi.waitFor(() => expect(sourceService.readSourceDirectory).toHaveBeenCalled());
    if (change === "workspace" || change === "workspace-aba") {
      store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
      if (change === "workspace-aba") store.dispatch(workspaceLoaded(makeWorkspaceSummary()));
    }
    if (change === "summary")
      store.dispatch(summaryRefreshed(makeWorkspaceSummary({ root: "/other" })));
    if (change === "subtab") store.dispatch(filesSubtabChanged("workspace"));
    if (change === "sidebar") store.dispatch(sidebarViewChanged("tasks"));
    if (change === "source-collapse")
      store.dispatch(
        sourceBrowserSlice.actions.expansionChanged({ path: "pivan:repository:app", open: false }),
      );
    if (change === "workspace-collapse")
      store.dispatch(directoryExpandedStateSynced({ path: "/ws/scratch.noindex", isOpen: true }));
    if (change === "abort") pending.abort();
    finish([]);
    await expect(pending.unwrap()).rejects.toBeDefined();
    expect(store.getState().sourceBrowser.selected).toBeNull();
    expect(store.getState().uiPrefs.sidebarHidden).toBe(true);
  });
  it("a newer reveal to the other tree wins a pending old source request", async () => {
    const store = setup();
    let finish!: (entries: FileTreeEntry[]) => void;
    vi.mocked(sourceService.readSourceDirectory).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const old = store.dispatch(revealDirectoryInFileBrowser(sourceArgs));
    await vi.waitFor(() => expect(sourceService.readSourceDirectory).toHaveBeenCalled());
    await store
      .dispatch(revealDirectoryInFileBrowser({ workspaceRoot: "/ws", path: scratch }))
      .unwrap();
    finish([]);
    await expect(old.unwrap()).rejects.toBeDefined();
    expect(store.getState().uiPrefs.filesSubtab).toBe("workspace");
    expect(store.getState().workspace.projectSelectedPath).toBe(scratch);
    expect(store.getState().sourceBrowser.selected).toBeNull();
  });
  it("a newer Sources reveal wins a pending scratch read", async () => {
    const store = setup();
    let finish!: (entries: FileTreeEntry[]) => void;
    vi.mocked(workspaceService.readWorkspaceDirectory).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const old = store.dispatch(
      revealDirectoryInFileBrowser({ workspaceRoot: "/ws", path: scratch }),
    );
    await store.dispatch(revealDirectoryInFileBrowser(sourceArgs)).unwrap();
    finish(listings["/ws"]);
    await expect(old.unwrap()).rejects.toBeDefined();
    expect(store.getState().uiPrefs.filesSubtab).toBe("sources");
    expect(store.getState().sourceBrowser.selected).toBe(checkout.path);
    expect(store.getState().workspace.projectSelectedPath).toBeNull();
  });
});
