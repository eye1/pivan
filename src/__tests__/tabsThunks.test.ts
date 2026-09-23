import { describe, it, expect, vi, beforeEach } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import { tabsSlice } from "../features/editor/state/tabsSlice";
import { workspaceSlice, workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { recentsSlice } from "../features/editor/state/recentsSlice";
import {
  openFile,
  openFileWithSystemApp,
  userOpenCockpit,
  userToggleCockpit,
  saveTabContent,
} from "../features/editor/commands";
import { makeWorkspaceSummary } from "./factories/index";
import type { RootState } from "../store/store";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const { mockReadFile, mockWriteFile, mockOpenDefault } = vi.hoisted(() => ({
  mockReadFile: vi.fn(),
  mockWriteFile: vi.fn(),
  mockOpenDefault: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: (path: string) => mockReadFile(path),
  writeWorkspaceFile: (path: string, content: string) => mockWriteFile(path, content),
  openWorkspacePathInDefaultApp: (path: string) => mockOpenDefault(path),
  readWorkspaceAssetDataUrl: () => Promise.resolve("data:image/png;base64,abc"),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const WS = makeWorkspaceSummary({ root: "/ws" });

function createStore() {
  return configureStore({
    reducer: {
      tabs: tabsSlice.reducer,
      workspace: workspaceSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
      recents: recentsSlice.reducer,
    },
  });
}

// ---------------------------------------------------------------------------
// openFile
// ---------------------------------------------------------------------------

describe("tabsThunks — openFile", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("opens a markdown file as a new tab", async () => {
    mockReadFile.mockResolvedValue("# Hello world");
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));

    await store.dispatch(openFile({ path: "/ws/readme.md", source: "project" }));

    const state = store.getState() as RootState;
    const tab = Object.values(state.tabs.byId)[0];
    expect(tab).toBeDefined();
    expect(tab?.path).toBe("/ws/readme.md");
    expect(tab?.content).toBe("# Hello world");
    expect(tab?.kind).toBe("project-file");
    expect(tab?.isMarkdown).toBe(true);
    expect(state.tabs.activeTabId).toBe(tab?.id);
  });

  it.each(["", "A possible idea\n\n- arbitrary **Markdown** — no schema\n"])(
    "round-trips epic notes through the existing editable save/reopen flow: %j",
    async (content) => {
      const path = "/ws/epics/E0005-pivan/notes.md";
      let disk = "";
      mockReadFile.mockImplementation(async () => disk);
      mockWriteFile.mockImplementation(async (_path, value) => {
        disk = value;
      });
      const store = createStore();
      await store.dispatch(openFile({ path, source: "project" }));
      const tab = Object.values(store.getState().tabs.byId)[0]!;
      expect(tab.isReadOnly).toBe(false);
      await store.dispatch(saveTabContent({ tabId: tab.id, path, content }));
      expect(mockWriteFile).toHaveBeenCalledWith(path, content);
      const reopened = createStore();
      await reopened.dispatch(openFile({ path, source: "project" }));
      expect(Object.values(reopened.getState().tabs.byId)[0]?.content).toBe(content);
    },
  );

  it("reports missing legacy epic notes without creating a file or tab", async () => {
    mockReadFile.mockRejectedValue(new Error("ENOENT"));
    const store = createStore();
    await store.dispatch(openFile({ path: "/ws/epics/E0005-pivan/notes.md", source: "project" }));
    expect(Object.values(store.getState().tabs.byId)).toHaveLength(0);
    expect(store.getState().uiPrefs.workspaceError).toContain("ENOENT");
    expect(mockWriteFile).not.toHaveBeenCalled();
  });

  it("opens Pi read-file references as read-only task-cockpit preview tabs", async () => {
    mockReadFile.mockResolvedValue("export const value = 1;\n");
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));
    const path =
      "/Users/example/Library/Application Support/com.pivan.app/worktrees/repohub-gui/t0755/src/App.tsx";

    await store.dispatch(openFile({ path, source: "task-cockpit" }));

    const state = store.getState() as RootState;
    const tab = state.tabs.byId[`task-cockpit:${path}`];
    expect(tab).toBeDefined();
    expect(tab?.kind).toBe("task-artifact");
    expect(tab?.content).toBe("export const value = 1;\n");
    expect(tab?.isReadOnly).toBe(true);
    expect(tab?.isDirty).toBe(false);
    expect(state.recents.entries).toHaveLength(0);
    expect(mockReadFile).toHaveBeenCalledWith(path);
    expect(mockOpenDefault).not.toHaveBeenCalled();
  });

  it("opens JSON files internally with JSON language", async () => {
    mockReadFile.mockResolvedValue('{"ok": true}\n');
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));

    await store.dispatch(openFile({ path: "/ws/config.json", source: "project" }));

    const state = store.getState() as RootState;
    const tab = Object.values(state.tabs.byId)[0];
    expect(tab?.path).toBe("/ws/config.json");
    expect(tab?.content).toBe('{"ok": true}\n');
    expect(tab?.language).toBe("json");
    expect(tab?.kind).toBe("project-file");
    expect(mockReadFile).toHaveBeenCalledWith("/ws/config.json");
    expect(mockOpenDefault).not.toHaveBeenCalled();
  });

  it("opens JSONL files internally instead of using the default app", async () => {
    mockReadFile.mockResolvedValue('{"event":"one"}\n{"event":"two"}\n');
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));

    await store.dispatch(
      openFile({ path: "/ws/local-ci-history/2026-07-21.jsonl", source: "project" }),
    );

    const state = store.getState() as RootState;
    const tab = Object.values(state.tabs.byId)[0];
    expect(tab?.path).toBe("/ws/local-ci-history/2026-07-21.jsonl");
    expect(tab?.content).toBe('{"event":"one"}\n{"event":"two"}\n');
    expect(tab?.language).toBe("json");
    expect(tab?.kind).toBe("project-file");
    expect(mockReadFile).toHaveBeenCalledWith("/ws/local-ci-history/2026-07-21.jsonl");
    expect(mockOpenDefault).not.toHaveBeenCalled();
  });

  it("activates an existing tab instead of creating a duplicate", async () => {
    mockReadFile.mockResolvedValue("# Content");
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));

    // Open once
    await store.dispatch(openFile({ path: "/ws/readme.md", source: "project" }));
    // Open again — should activate existing
    await store.dispatch(openFile({ path: "/ws/readme.md", source: "project" }));

    const state = store.getState() as RootState;
    const tabs = Object.values(state.tabs.byId);
    expect(tabs).toHaveLength(1); // No duplicate
    expect(mockReadFile).toHaveBeenCalledTimes(1); // Only read once
  });

  it("opens non-text files in default app instead of a tab", async () => {
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));

    // Use a binary file type that isn't text-previewable
    // .png is considered text-previewable (image tab), use .dmg instead
    await store.dispatch(openFile({ path: "/ws/app.dmg", source: "project" }));

    // No tab created — opened in default app
    const state = store.getState() as RootState;
    const tabs = Object.values(state.tabs.byId);
    expect(tabs).toHaveLength(0);
    expect(mockOpenDefault).toHaveBeenCalledWith("/ws/app.dmg");
  });

  it("force-opens markdown files with the system app without creating a tab", async () => {
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));

    await store.dispatch(openFileWithSystemApp({ path: "/ws/readme.md" }));

    const state = store.getState() as RootState;
    expect(Object.values(state.tabs.byId)).toHaveLength(0);
    expect(mockReadFile).not.toHaveBeenCalled();
    expect(mockOpenDefault).toHaveBeenCalledWith("/ws/readme.md");
    expect(state.uiPrefs.workspaceError).toBeNull();
  });

  it("surfaces system-app open errors", async () => {
    mockOpenDefault.mockRejectedValue(new Error("no handler"));
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));

    await store.dispatch(openFileWithSystemApp({ path: "/ws/readme.md" }));

    const state = store.getState() as RootState;
    expect(state.uiPrefs.workspaceError).toBe("Failed to open file /ws/readme.md: no handler");
  });

  it("handles read errors gracefully", async () => {
    mockReadFile.mockRejectedValue(new Error("ENOENT"));
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));

    await store.dispatch(openFile({ path: "/ws/missing.md", source: "project" }));

    const state = store.getState() as RootState;
    expect(state.uiPrefs.workspaceError).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// userOpenCockpit / userToggleCockpit
// ---------------------------------------------------------------------------

describe("tabsThunks — userOpenCockpit", () => {
  it("opens and activates cockpit from a file tab", async () => {
    const store = configureStore({
      reducer: {
        tabs: tabsSlice.reducer,
        workspace: workspaceSlice.reducer,
        uiPrefs: uiPrefsSlice.reducer,
        recents: recentsSlice.reducer,
      },
      preloadedState: {
        uiPrefs: { cockpitVisible: false } as unknown as ReturnType<
          typeof uiPrefsSlice.getInitialState
        >,
        tabs: {
          byId: {
            "tab-1": {
              id: "tab-1",
              path: "/ws/readme.md",
              name: "readme.md",
              content: "",
              savedContent: "",
              isDirty: false,
              language: "markdown",
              isMarkdown: true,
              isImage: false,
              imageUrl: null,
              isReadOnly: false,
              kind: "project-file",
            },
          },
          order: ["tab-1"],
          activeTabId: "tab-1",
          previousActiveTabId: null,
        } as unknown as ReturnType<typeof tabsSlice.getInitialState>,
      },
    });

    await store.dispatch(userOpenCockpit());

    const state = store.getState() as RootState;
    expect(state.uiPrefs.cockpitVisible).toBe(true);
    expect(state.tabs.activeTabId).toBe("task-cockpit:live");
  });

  it("keeps cockpit visible and active when repeated from the live cockpit", async () => {
    const store = configureStore({
      reducer: {
        tabs: tabsSlice.reducer,
        workspace: workspaceSlice.reducer,
        uiPrefs: uiPrefsSlice.reducer,
        recents: recentsSlice.reducer,
      },
      preloadedState: {
        uiPrefs: { cockpitVisible: true } as unknown as ReturnType<
          typeof uiPrefsSlice.getInitialState
        >,
        tabs: {
          byId: {
            "tab-1": {
              id: "tab-1",
              path: "/ws/readme.md",
              name: "readme.md",
              content: "",
              savedContent: "",
              isDirty: false,
              language: "markdown",
              isMarkdown: true,
              isImage: false,
              imageUrl: null,
              isReadOnly: false,
              kind: "project-file",
            },
          },
          order: ["tab-1"],
          activeTabId: "task-cockpit:live",
          previousActiveTabId: "tab-1",
        } as unknown as ReturnType<typeof tabsSlice.getInitialState>,
      },
    });

    await store.dispatch(userOpenCockpit());

    const state = store.getState() as RootState;
    expect(state.uiPrefs.cockpitVisible).toBe(true);
    expect(state.tabs.activeTabId).toBe("task-cockpit:live");
  });
});

describe("tabsThunks — userToggleCockpit", () => {
  it("shows cockpit when hidden", async () => {
    const store = configureStore({
      reducer: {
        tabs: tabsSlice.reducer,
        workspace: workspaceSlice.reducer,
        uiPrefs: uiPrefsSlice.reducer,
        recents: recentsSlice.reducer,
      },
      preloadedState: {
        uiPrefs: { cockpitVisible: false } as unknown as ReturnType<
          typeof uiPrefsSlice.getInitialState
        >,
      },
    });

    await store.dispatch(userToggleCockpit());

    const state = store.getState() as RootState;
    expect(state.uiPrefs.cockpitVisible).toBe(true);
  });

  it("activates cockpit on first click when cockpit is visible but a file tab is active", async () => {
    const store = configureStore({
      reducer: {
        tabs: tabsSlice.reducer,
        workspace: workspaceSlice.reducer,
        uiPrefs: uiPrefsSlice.reducer,
        recents: recentsSlice.reducer,
      },
      preloadedState: {
        uiPrefs: { cockpitVisible: true } as unknown as ReturnType<
          typeof uiPrefsSlice.getInitialState
        >,
        tabs: {
          byId: {
            "tab-1": {
              id: "tab-1",
              path: "/ws/readme.md",
              name: "readme.md",
              content: "",
              savedContent: "",
              isDirty: false,
              language: "markdown",
              isMarkdown: true,
              isImage: false,
              imageUrl: null,
              isReadOnly: false,
              kind: "project-file",
            },
          },
          order: ["tab-1"],
          activeTabId: "tab-1",
          previousActiveTabId: null,
        } as unknown as ReturnType<typeof tabsSlice.getInitialState>,
      },
    });

    await store.dispatch(userToggleCockpit());

    const state = store.getState() as RootState;
    expect(state.uiPrefs.cockpitVisible).toBe(true);
    expect(state.tabs.activeTabId).toBe("task-cockpit:live");
  });

  it("opens cockpit explicitly when no file tabs are open", async () => {
    const store = createStore();

    await store.dispatch(userToggleCockpit());

    const state = store.getState() as RootState;
    expect(state.uiPrefs.cockpitVisible).toBe(true);
    expect(state.tabs.activeTabId).toBe("task-cockpit:live");
  });

  it("restores previous tab when hiding cockpit that was active", async () => {
    const LIVE_ID = "task-cockpit:live";
    const store = configureStore({
      reducer: {
        tabs: tabsSlice.reducer,
        workspace: workspaceSlice.reducer,
        uiPrefs: uiPrefsSlice.reducer,
        recents: recentsSlice.reducer,
      },
      preloadedState: {
        uiPrefs: { cockpitVisible: true } as unknown as ReturnType<
          typeof uiPrefsSlice.getInitialState
        >,
        tabs: {
          byId: {
            "tab-1": {
              id: "tab-1",
              path: "/ws/readme.md",
              name: "readme.md",
              content: "",
              savedContent: "",
              isDirty: false,
              language: "markdown",
              isMarkdown: true,
              isImage: false,
              imageUrl: null,
              isReadOnly: false,
              kind: "project-file",
            },
          },
          order: ["tab-1"],
          activeTabId: LIVE_ID,
          previousActiveTabId: "tab-1",
        } as unknown as ReturnType<typeof tabsSlice.getInitialState>,
      },
    });

    await store.dispatch(userToggleCockpit());
    const state = store.getState() as RootState;
    expect(state.uiPrefs.cockpitVisible).toBe(false);
    expect(state.tabs.activeTabId).toBe("tab-1");
  });
});

// ---------------------------------------------------------------------------
// saveTabContent
// ---------------------------------------------------------------------------

describe("tabsThunks — saveTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("writes file content and dispatches saved", async () => {
    mockWriteFile.mockResolvedValue(undefined);
    const store = createStore();
    // Pre-open the tab so tabContentSaved has an existing entry to update
    store.dispatch({
      type: "tabs/tabOpened",
      payload: {
        id: "t1",
        path: "/ws/file.ts",
        name: "file.ts",
        content: "old",
        savedContent: "old",
        isDirty: true,
        language: "typescript",
        isMarkdown: false,
        isImage: false,
        imageUrl: null,
        isReadOnly: false,
        kind: "project-file",
      },
    });

    await store.dispatch(
      saveTabContent({ tabId: "t1", path: "/ws/file.ts", content: "new content" }),
    );

    expect(mockWriteFile).toHaveBeenCalledWith("/ws/file.ts", "new content");

    const state = store.getState() as RootState;
    const tab = state.tabs.byId["t1"];
    // tabContentSaved updates savedContent
    expect(tab?.savedContent).toBe("new content");
    expect(state.uiPrefs.workspaceError).toBeNull();
  });

  it("surfaces write errors", async () => {
    mockWriteFile.mockRejectedValue(new Error("disk full"));
    const store = createStore();

    await store.dispatch(saveTabContent({ tabId: "t1", path: "/ws/file.ts", content: "data" }));

    const state = store.getState() as RootState;
    expect(state.uiPrefs.workspaceError).toBeTruthy();
  });
});
