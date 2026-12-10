import { beforeEach, describe, expect, it, vi } from "vitest";
import { tabOpened, gitDiffTabOpened, userTabActivated } from "../features/editor/state/tabsSlice";
import {
  openFile,
  refreshActiveTab,
  refreshOpenCleanTabsFromDisk,
} from "../features/editor/commands";
import type { RootState } from "../store/store";
import { createTestStore } from "./factories/index";

const { mockReadFile, mockReadAsset } = vi.hoisted(() => ({
  mockReadFile: vi.fn(),
  mockReadAsset: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: (path: string) => mockReadFile(path),
  readWorkspaceAssetDataUrl: (path: string) => mockReadAsset(path),
  writeWorkspaceFile: vi.fn(),
  openWorkspacePathInDefaultApp: vi.fn(),
}));

function projectTab(path: string, content = "old", isDirty = false) {
  return tabOpened({
    id: `project:${path}`,
    path,
    name: path.split("/").pop() ?? path,
    content,
    savedContent: content,
    isDirty,
    language: path.endsWith(".md") ? "markdown" : "typescript",
    isMarkdown: path.endsWith(".md"),
    isImage: false,
    imageUrl: null,
    isReadOnly: false,
    kind: "project-file",
  });
}

function imageTab(path: string, imageUrl = "data:image/png;base64,old") {
  return tabOpened({
    id: `project:${path}`,
    path,
    name: path.split("/").pop() ?? path,
    content: "",
    savedContent: "",
    isDirty: false,
    language: "plaintext",
    isMarkdown: false,
    isImage: true,
    imageUrl,
    isReadOnly: true,
    kind: "project-file",
  });
}

describe("tabsThunks extra coverage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refreshes changed clean text/image tabs and skips dirty or diff tabs", async () => {
    mockReadFile.mockResolvedValue("new markdown");
    mockReadAsset.mockResolvedValue("data:image/png;base64,new");
    const store = createTestStore();
    store.dispatch(projectTab("/ws/notes.md", "old markdown", false));
    store.dispatch(projectTab("/ws/dirty.md", "dirty content", true));
    store.dispatch(imageTab("/ws/logo.png"));
    store.dispatch(gitDiffTabOpened({ path: "/ws/notes.md" }));

    await store.dispatch(refreshOpenCleanTabsFromDisk());

    const state = store.getState() as RootState;
    expect(mockReadFile).toHaveBeenCalledTimes(1);
    expect(mockReadFile).toHaveBeenCalledWith("/ws/notes.md");
    expect(mockReadAsset).toHaveBeenCalledWith("/ws/logo.png");
    expect(state.tabs.byId["project:/ws/notes.md"]?.content).toBe("new markdown");
    expect(state.tabs.byId["project:/ws/logo.png"]?.imageUrl).toBe("data:image/png;base64,new");
    expect(state.tabs.byId["project:/ws/dirty.md"]?.content).toBe("dirty content");
  });

  it("filters refresh to a single path when requested", async () => {
    mockReadFile.mockResolvedValue("filtered content");
    const store = createTestStore();
    store.dispatch(projectTab("/ws/a.md"));
    store.dispatch(projectTab("/ws/b.md"));

    await store.dispatch(refreshOpenCleanTabsFromDisk("/ws/b.md"));

    expect(mockReadFile).toHaveBeenCalledTimes(1);
    expect(mockReadFile).toHaveBeenCalledWith("/ws/b.md");
  });

  it("rejects an older clean-tab read that completes after a newer refresh", async () => {
    const store = createTestStore();
    const path = "/ws/plan.md";
    store.dispatch(projectTab(path));

    let resolveOlder!: (value: string) => void;
    let resolveNewer!: (value: string) => void;
    mockReadFile
      .mockImplementationOnce(() => new Promise<string>((resolve) => (resolveOlder = resolve)))
      .mockImplementationOnce(() => new Promise<string>((resolve) => (resolveNewer = resolve)));

    const older = store.dispatch(refreshOpenCleanTabsFromDisk(path));
    const newer = store.dispatch(refreshOpenCleanTabsFromDisk(path));
    resolveNewer("final content");
    await newer;
    resolveOlder("stale content");
    await older;

    expect((store.getState() as RootState).tabs.byId[`project:${path}`]?.content).toBe(
      "final content",
    );
  });

  it("re-opens a regenerated image in the same artifact tab", async () => {
    const request = { path: "/ws/artifacts/00-overview.png", source: "task-artifact" } as const;
    const store = createTestStore();
    mockReadAsset.mockResolvedValueOnce("data:image/png;base64,old");
    await store.dispatch(openFile(request));
    const id = store.getState().tabs.activeTabId!;
    expect(store.getState().tabs.byId[id]).toMatchObject({
      imageUrl: "data:image/png;base64,old",
    });

    mockReadAsset.mockResolvedValueOnce("data:image/png;base64,new");
    await store.dispatch(openFile(request));

    expect(store.getState().tabs).toMatchObject({ activeTabId: id, order: [id] });
    expect(store.getState().tabs.byId[id]).toMatchObject({
      imageUrl: "data:image/png;base64,new",
    });
  });

  it("re-opens clean text from disk without reading or overwriting a dirty tab", async () => {
    const store = createTestStore();
    const clean = projectTab("/ws/clean.md");
    const dirty = projectTab("/ws/dirty.md", "unsaved buffer", true);
    store.dispatch(clean);
    store.dispatch(dirty);
    mockReadFile.mockResolvedValueOnce("new disk text");

    await store.dispatch(openFile({ path: clean.payload.path, source: "project" }));
    expect(store.getState().tabs.activeTabId).toBe(clean.payload.id);
    expect(store.getState().tabs.byId[clean.payload.id]).toMatchObject({
      content: "new disk text",
      savedContent: "new disk text",
    });

    await store.dispatch(openFile({ path: dirty.payload.path, source: "project" }));
    expect(mockReadFile.mock.calls).toEqual([[clean.payload.path]]);
    expect(store.getState().tabs.activeTabId).toBe(dirty.payload.id);
    expect(store.getState().tabs.byId[dirty.payload.id]).toEqual(dirty.payload);
  });

  it("does not navigate on a failed revisit or discard the last image on a failed refresh", async () => {
    const store = createTestStore();
    const image = imageTab("/ws/artifacts/00-overview.png");
    store.dispatch(image);
    store.dispatch(projectTab("/ws/other.md"));
    const before = store.getState().tabs;
    mockReadAsset.mockRejectedValueOnce(new Error("ENOENT"));

    await store.dispatch(openFile({ path: image.payload.path, source: "project" }));
    expect(store.getState().tabs).toMatchObject({
      activeTabId: before.activeTabId,
      activationRequestId: before.activationRequestId,
      order: before.order,
      byId: before.byId,
    });
    expect(mockReadAsset).toHaveBeenCalledWith(image.payload.path);

    store.dispatch(userTabActivated(image.payload.id));
    mockReadAsset.mockRejectedValueOnce(new Error("ENOENT"));
    await store.dispatch(refreshActiveTab());
    expect(store.getState().tabs.activeTabId).toBe(image.payload.id);
    expect(store.getState().tabs.byId[image.payload.id]).toEqual(image.payload);
    expect(mockReadAsset).toHaveBeenCalledTimes(2);
  });

  it("does not steal focus when a pending revisit completes after newer navigation", async () => {
    const store = createTestStore();
    const first = projectTab("/ws/first.md");
    const second = projectTab("/ws/second.md");
    store.dispatch(first);
    store.dispatch(second);
    let finish!: (value: string) => void;
    mockReadFile.mockImplementationOnce(() => new Promise<string>((resolve) => (finish = resolve)));
    const pending = store.dispatch(openFile({ path: first.payload.path, source: "project" }));
    store.dispatch(userTabActivated(second.payload.id));
    finish("updated");
    await pending;
    expect(store.getState().tabs.activeTabId).toBe(second.payload.id);
    expect(store.getState().tabs.byId[first.payload.id].content).toBe("updated");
  });

  it("refreshes the active markdown tab from disk", async () => {
    mockReadFile.mockResolvedValue("# updated");
    const store = createTestStore();
    store.dispatch(projectTab("/ws/plan.md", "# old"));

    await store.dispatch(refreshActiveTab());

    const state = store.getState() as RootState;
    expect(mockReadFile).toHaveBeenCalledWith("/ws/plan.md");
    expect(state.tabs.byId["project:/ws/plan.md"]?.savedContent).toBe("# updated");
    expect(state.uiPrefs.workspaceError).toBeNull();
  });

  it("surfaces refreshActiveTab read failures", async () => {
    mockReadFile.mockRejectedValue(new Error("ENOENT"));
    const store = createTestStore();
    store.dispatch(projectTab("/ws/trace.md", "# old"));

    await store.dispatch(refreshActiveTab());

    const state = store.getState() as RootState;
    expect(state.uiPrefs.workspaceError).toBe("Failed to refresh /ws/trace.md: ENOENT");
  });

  it("returns early when the active tab is a git diff", async () => {
    const store = createTestStore();
    store.dispatch(gitDiffTabOpened({ path: "/ws/notes.md" }));

    await store.dispatch(refreshActiveTab());

    expect(mockReadFile).not.toHaveBeenCalled();
  });
});
