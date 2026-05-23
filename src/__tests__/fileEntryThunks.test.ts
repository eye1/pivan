import { beforeEach, describe, expect, it, vi } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import { createEntry, deleteEntry } from "../store/thunks/fileEntryThunks";
import {
  modalSlice,
  createEntryRequestSet,
  deleteEntryRequestSet,
} from "../store/slices/modalSlice";
import { workspaceSlice } from "../store/slices/workspaceSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { tabsSlice, tabOpened } from "../store/slices/tabsSlice";
import { gitSlice, gitDiffPathSelected } from "../store/slices/gitSlice";
import { recentsSlice } from "../store/slices/recentsSlice";
import type { RootState } from "../store/store";

const {
  mockCreateWorkspaceDirectory,
  mockCreateWorkspaceFile,
  mockDeleteWorkspaceEntry,
  mockReadWorkspaceDirectory,
  mockReadWorkspaceFile,
} = vi.hoisted(() => ({
  mockCreateWorkspaceDirectory: vi.fn(),
  mockCreateWorkspaceFile: vi.fn(),
  mockDeleteWorkspaceEntry: vi.fn(),
  mockReadWorkspaceDirectory: vi.fn(),
  mockReadWorkspaceFile: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  createWorkspaceDirectory: (parentPath: string, name: string) =>
    mockCreateWorkspaceDirectory(parentPath, name),
  createWorkspaceFile: (parentPath: string, name: string, content: string) =>
    mockCreateWorkspaceFile(parentPath, name, content),
  deleteWorkspaceEntry: (path: string) => mockDeleteWorkspaceEntry(path),
  readWorkspaceDirectory: (path: string) => mockReadWorkspaceDirectory(path),
  readWorkspaceFile: (path: string) => mockReadWorkspaceFile(path),
  openWorkspacePathInDefaultApp: vi.fn(),
  readWorkspaceAssetDataUrl: vi.fn(),
  writeWorkspaceFile: vi.fn(),
  scanCurrentWorkspace: vi.fn(),
  searchWorkspaceFiles: vi.fn(),
}));

function createStore() {
  return configureStore({
    reducer: {
      modal: modalSlice.reducer,
      workspace: workspaceSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
      tabs: tabsSlice.reducer,
      git: gitSlice.reducer,
      recents: recentsSlice.reducer,
    },
  });
}

function openProjectTab(path: string) {
  return tabOpened({
    id: `project-file:${path}`,
    path,
    name: path.split("/").pop() ?? path,
    content: "content",
    savedContent: "content",
    isDirty: false,
    language: "markdown",
    isMarkdown: true,
    isImage: false,
    imageUrl: null,
    isReadOnly: false,
    kind: "project-file",
  });
}

describe("fileEntryThunks — createEntry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns early when there is no create request", async () => {
    const store = createStore();

    await store.dispatch(createEntry());

    expect(mockCreateWorkspaceDirectory).not.toHaveBeenCalled();
    expect(mockCreateWorkspaceFile).not.toHaveBeenCalled();
  });

  it("surfaces a validation error for blank directory names", async () => {
    const store = createStore();
    store.dispatch(createEntryRequestSet({ parentPath: "/ws", kind: "directory", value: "   " }));

    await store.dispatch(createEntry());

    const state = store.getState() as RootState;
    expect(state.uiPrefs.workspaceError).toBe("Please enter a folder name.");
  });

  it("creates a directory, refreshes the parent, expands it, and selects the new path", async () => {
    mockCreateWorkspaceDirectory.mockResolvedValue("/ws/docs");
    mockReadWorkspaceDirectory.mockResolvedValue([
      { name: "docs", path: "/ws/docs", isDirectory: true, isFile: false },
    ]);
    const store = createStore();
    store.dispatch(createEntryRequestSet({ parentPath: "/ws", kind: "directory", value: "docs" }));

    await store.dispatch(createEntry());

    const state = store.getState() as RootState;
    expect(mockCreateWorkspaceDirectory).toHaveBeenCalledWith("/ws", "docs");
    expect(mockReadWorkspaceDirectory).toHaveBeenCalledWith("/ws");
    expect(state.workspace.expandedPaths).toContain("/ws");
    expect(state.workspace.projectSelectedPath).toBe("/ws/docs");
    expect(state.modal.createEntryRequest).toBeNull();
    expect(state.uiPrefs.workspaceError).toBeNull();
  });

  it("creates a file, refreshes the parent, and opens the new tab", async () => {
    mockCreateWorkspaceFile.mockResolvedValue("/ws/notes.md");
    mockReadWorkspaceDirectory.mockResolvedValue([
      { name: "notes.md", path: "/ws/notes.md", isDirectory: false, isFile: true },
    ]);
    mockReadWorkspaceFile.mockResolvedValue("");
    const store = createStore();
    store.dispatch(createEntryRequestSet({ parentPath: "/ws", kind: "md", value: "notes" }));

    await store.dispatch(createEntry());

    const state = store.getState() as RootState;
    expect(mockCreateWorkspaceFile).toHaveBeenCalledWith("/ws", "notes.md", "");
    expect(mockReadWorkspaceDirectory).toHaveBeenCalledWith("/ws");
    expect(mockReadWorkspaceFile).toHaveBeenCalledWith("/ws/notes.md");
    expect(state.tabs.byId["project:/ws/notes.md"]?.path).toBe("/ws/notes.md");
    expect(state.modal.createEntryRequest).toBeNull();
    expect(state.uiPrefs.workspaceError).toBeNull();
  });

  it("surfaces service failures without clearing the request", async () => {
    mockCreateWorkspaceDirectory.mockRejectedValue(new Error("permission denied"));
    const store = createStore();
    store.dispatch(
      createEntryRequestSet({ parentPath: "/ws", kind: "directory", value: "secret" }),
    );

    await store.dispatch(createEntry());

    const state = store.getState() as RootState;
    expect(state.uiPrefs.workspaceError).toContain(
      "Failed to create folder in /ws: permission denied",
    );
    expect(state.modal.createEntryRequest).toEqual({
      parentPath: "/ws",
      kind: "directory",
      value: "secret",
    });
  });
});

describe("fileEntryThunks — deleteEntry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns early when there is no delete request", async () => {
    const store = createStore();

    await store.dispatch(deleteEntry());

    expect(mockDeleteWorkspaceEntry).not.toHaveBeenCalled();
  });

  it("deletes an entry, refreshes the parent, closes matching tabs, and clears the diff selection", async () => {
    mockDeleteWorkspaceEntry.mockResolvedValue(undefined);
    mockReadWorkspaceDirectory.mockResolvedValue([]);
    const store = createStore();

    store.dispatch(openProjectTab("/ws/keep.md"));
    store.dispatch(openProjectTab("/ws/docs/file.md"));
    store.dispatch(gitDiffPathSelected("/ws/docs/file.md"));
    store.dispatch(
      deleteEntryRequestSet({
        parentPath: "/ws",
        targetPath: "/ws/docs",
        kind: "directory",
      }),
    );

    await store.dispatch(deleteEntry());

    const state = store.getState() as RootState;
    expect(mockDeleteWorkspaceEntry).toHaveBeenCalledWith("/ws/docs");
    expect(mockReadWorkspaceDirectory).toHaveBeenCalledWith("/ws");
    expect(state.tabs.byId["project-file:/ws/docs/file.md"]).toBeUndefined();
    expect(state.tabs.byId["project-file:/ws/keep.md"]?.path).toBe("/ws/keep.md");
    expect(state.tabs.activeTabId).toBe("project-file:/ws/keep.md");
    expect(state.git.selectedDiffPath).toBe("");
    expect(state.modal.deleteEntryRequest).toBeNull();
    expect(state.uiPrefs.workspaceError).toBeNull();
  });

  it("surfaces delete failures", async () => {
    mockDeleteWorkspaceEntry.mockRejectedValue(new Error("rm failed"));
    const store = createStore();
    store.dispatch(
      deleteEntryRequestSet({
        parentPath: "/ws",
        targetPath: "/ws/file.md",
        kind: "file",
      }),
    );

    await store.dispatch(deleteEntry());

    const state = store.getState() as RootState;
    expect(state.uiPrefs.workspaceError).toBe("Failed to delete file /ws/file.md: rm failed");
  });
});
