import { describe, it, expect } from "vitest";
import { workspaceSlice } from "../store/slices/workspaceSlice";
import type { WorkspaceState } from "../store/slices/workspaceSlice";

const { reducer, actions } = workspaceSlice;

// ---------------------------------------------------------------------------
// Initial state
// ---------------------------------------------------------------------------

describe("workspaceSlice — initial state", () => {
  it("has null summary, empty entries, empty expandedPaths", () => {
    const state = reducer(undefined, { type: "@@INIT" });
    expect(state.summary).toBeNull();
    expect(state.directoryEntries).toEqual({});
    expect(state.expandedPaths).toEqual([]);
    expect(state.loadingDirectories).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// workspaceLoaded
// ---------------------------------------------------------------------------

describe("workspaceSlice — workspaceLoaded", () => {
  it("sets the workspace summary", () => {
    const summary = { rootPath: "/ws", taskCount: 5, epicCount: 2 };
    const state = reducer(undefined, actions.workspaceLoaded(summary as any));
    expect(state.summary).toEqual(summary);
  });
});

// ---------------------------------------------------------------------------
// summaryRefreshed
// ---------------------------------------------------------------------------

describe("workspaceSlice — summaryRefreshed", () => {
  it("replaces the summary", () => {
    const initial = { rootPath: "/ws", taskCount: 5, epicCount: 2 };
    const updated = { rootPath: "/ws", taskCount: 10, epicCount: 3 };
    const prev = reducer(undefined, actions.workspaceLoaded(initial as any));
    const state = reducer(prev, actions.summaryRefreshed(updated as any));
    expect(state.summary).toEqual(updated);
  });
});

// ---------------------------------------------------------------------------
// directoryLoaded
// ---------------------------------------------------------------------------

describe("workspaceSlice — directoryLoaded", () => {
  it("stores directory entries and removes from loading list", () => {
    const prev: WorkspaceState = {
      summary: null,
      directoryEntries: {},
      expandedPaths: [],
      loadingDirectories: ["/src"],
      projectSelectedPath: null,
    };
    const entries = [
      { name: "index.ts", path: "/src/index.ts", isDirectory: false, isFile: true },
      { name: "lib", path: "/src/lib", isDirectory: true, isFile: false },
    ];
    const state = reducer(prev, actions.directoryLoaded({ path: "/src", entries }));
    expect(state.directoryEntries["/src"]).toEqual(entries);
    expect(state.loadingDirectories).not.toContain("/src");
  });

  it("does not replace entries reference when listing is structurally identical", () => {
    const entries = [
      { name: "index.ts", path: "/src/index.ts", isDirectory: false, isFile: true },
      { name: "lib", path: "/src/lib", isDirectory: true, isFile: false },
    ];
    const prev: WorkspaceState = {
      summary: null,
      directoryEntries: { "/src": entries },
      expandedPaths: [],
      loadingDirectories: [],
      projectSelectedPath: null,
    };
    // Same structure, different array reference (as a backend re-scan would return)
    const sameListing = [
      { name: "index.ts", path: "/src/index.ts", isDirectory: false, isFile: true },
      { name: "lib", path: "/src/lib", isDirectory: true, isFile: false },
    ];
    const state = reducer(prev, actions.directoryLoaded({ path: "/src", entries: sameListing }));
    // Reference must be preserved — no re-render of the file tree.
    expect(state.directoryEntries["/src"]).toBe(entries);
  });

  it("replaces entries when a file is added", () => {
    const original = [
      { name: "index.ts", path: "/src/index.ts", isDirectory: false, isFile: true },
    ];
    const prev: WorkspaceState = {
      summary: null,
      directoryEntries: { "/src": original },
      expandedPaths: [],
      loadingDirectories: [],
      projectSelectedPath: null,
    };
    const updated = [
      { name: "index.ts", path: "/src/index.ts", isDirectory: false, isFile: true },
      { name: "new.ts", path: "/src/new.ts", isDirectory: false, isFile: true },
    ];
    const state = reducer(prev, actions.directoryLoaded({ path: "/src", entries: updated }));
    expect(state.directoryEntries["/src"]).not.toBe(original);
    expect(state.directoryEntries["/src"]).toEqual(updated);
  });

  it("overwrites existing entries for the same path", () => {
    const prev: WorkspaceState = {
      summary: null,
      directoryEntries: {
        "/src": [{ name: "old.ts", path: "/src/old.ts", isDirectory: false, isFile: true }],
      },
      expandedPaths: [],
      loadingDirectories: ["/src"],
      projectSelectedPath: null,
    };
    const entries = [{ name: "new.ts", path: "/src/new.ts", isDirectory: false, isFile: true }];
    const state = reducer(prev, actions.directoryLoaded({ path: "/src", entries }));
    expect(state.directoryEntries["/src"]).toEqual(entries);
  });
});

// ---------------------------------------------------------------------------
// directoryLoadStarted
// ---------------------------------------------------------------------------

describe("workspaceSlice — directoryLoadStarted", () => {
  it("adds path to loadingDirectories", () => {
    const state = reducer(undefined, actions.directoryLoadStarted("/src/lib"));
    expect(state.loadingDirectories).toContain("/src/lib");
  });

  it("does not duplicate if already loading", () => {
    const prev: WorkspaceState = {
      summary: null,
      directoryEntries: {},
      expandedPaths: [],
      loadingDirectories: ["/src"],
      projectSelectedPath: null,
    };
    const state = reducer(prev, actions.directoryLoadStarted("/src"));
    expect(state.loadingDirectories).toEqual(["/src"]);
  });
});

// ---------------------------------------------------------------------------
// directoryToggled
// ---------------------------------------------------------------------------

describe("workspaceSlice — directoryToggled", () => {
  it("adds path when not expanded", () => {
    const state = reducer(undefined, actions.directoryToggled("/src/lib"));
    expect(state.expandedPaths).toContain("/src/lib");
  });

  it("removes path when already expanded", () => {
    const prev: WorkspaceState = {
      summary: null,
      directoryEntries: {},
      expandedPaths: ["/src", "/src/lib"],
      loadingDirectories: [],
      projectSelectedPath: null,
    };
    const state = reducer(prev, actions.directoryToggled("/src/lib"));
    expect(state.expandedPaths).toEqual(["/src"]);
  });
});

// ---------------------------------------------------------------------------
// expandedPathsSet
// ---------------------------------------------------------------------------

describe("workspaceSlice — expandedPathsSet", () => {
  it("replaces expandedPaths entirely", () => {
    const prev: WorkspaceState = {
      summary: null,
      directoryEntries: {},
      expandedPaths: ["/old"],
      loadingDirectories: [],
      projectSelectedPath: null,
    };
    const state = reducer(prev, actions.expandedPathsSet(["/new1", "/new2"]));
    expect(state.expandedPaths).toEqual(["/new1", "/new2"]);
  });
});
