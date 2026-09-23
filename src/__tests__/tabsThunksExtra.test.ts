import { beforeEach, describe, expect, it, vi } from "vitest";
import { tabOpened, gitDiffTabOpened } from "../features/editor/state/tabsSlice";
import { refreshActiveTab, refreshOpenCleanTabsFromDisk } from "../features/editor/commands";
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
    id: `project-file:${path}`,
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
    id: `project-file:${path}`,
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
    expect(state.tabs.byId["project-file:/ws/notes.md"]?.content).toBe("new markdown");
    expect(state.tabs.byId["project-file:/ws/logo.png"]?.imageUrl).toBe(
      "data:image/png;base64,new",
    );
    expect(state.tabs.byId["project-file:/ws/dirty.md"]?.content).toBe("dirty content");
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

    expect((store.getState() as RootState).tabs.byId[`project-file:${path}`]?.content).toBe(
      "final content",
    );
  });

  it("refreshes the active markdown tab from disk", async () => {
    mockReadFile.mockResolvedValue("# updated");
    const store = createTestStore();
    store.dispatch(projectTab("/ws/plan.md", "# old"));

    await store.dispatch(refreshActiveTab());

    const state = store.getState() as RootState;
    expect(mockReadFile).toHaveBeenCalledWith("/ws/plan.md");
    expect(state.tabs.byId["project-file:/ws/plan.md"]?.savedContent).toBe("# updated");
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
