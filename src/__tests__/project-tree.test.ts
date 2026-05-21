import { describe, it, expect } from "vitest";
import {
  buildProjectTree,
  findProjectTreeNode,
  buildAncestorPaths,
  findTaskForPath,
} from "../parsers/project-tree";
import { clamp } from "../lib/format";
import type { FileTreeEntry, WorkspaceSummary } from "../types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeEntry(overrides: Partial<FileTreeEntry> = {}): FileTreeEntry {
  return {
    name: "file.ts",
    path: "/ws/file.ts",
    isDirectory: false,
    isFile: true,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// buildProjectTree
// ---------------------------------------------------------------------------

describe("buildProjectTree", () => {
  it("returns flat list for files", () => {
    const entries = [
      makeEntry({ name: "a.ts", path: "/ws/a.ts" }),
      makeEntry({ name: "b.ts", path: "/ws/b.ts" }),
    ];
    const tree = buildProjectTree(entries, {});
    expect(tree).toHaveLength(2);
    expect(tree[0]!.name).toBe("a.ts");
    expect(tree[0]!.children).toEqual([]);
  });

  it("builds nested tree for directories", () => {
    const entries = [makeEntry({ name: "src", path: "/ws/src", isDirectory: true, isFile: false })];
    const dirChildren = [makeEntry({ name: "App.tsx", path: "/ws/src/App.tsx" })];
    const tree = buildProjectTree(entries, { "/ws/src": dirChildren });
    expect(tree).toHaveLength(1);
    expect(tree[0]!.children).toHaveLength(1);
    expect(tree[0]!.children[0]!.name).toBe("App.tsx");
  });

  it("returns empty array for empty input", () => {
    expect(buildProjectTree([], {})).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// findProjectTreeNode
// ---------------------------------------------------------------------------

describe("findProjectTreeNode", () => {
  const entries = [makeEntry({ name: "src", path: "/ws/src", isDirectory: true, isFile: false })];
  const dirChildren = [makeEntry({ name: "App.tsx", path: "/ws/src/App.tsx" })];
  const tree = buildProjectTree(entries, { "/ws/src": dirChildren });

  it("finds root-level node", () => {
    const found = findProjectTreeNode(tree, "/ws/src");
    expect(found?.name).toBe("src");
  });

  it("finds nested child node", () => {
    const found = findProjectTreeNode(tree, "/ws/src/App.tsx");
    expect(found?.name).toBe("App.tsx");
  });

  it("returns null for non-existent path", () => {
    expect(findProjectTreeNode(tree, "/ws/nope")).toBeNull();
  });

  it("returns null for empty tree", () => {
    expect(findProjectTreeNode([], "/ws/x")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// buildAncestorPaths
// ---------------------------------------------------------------------------

describe("buildAncestorPaths", () => {
  it("returns all ancestor directories", () => {
    const ancestors = buildAncestorPaths("/ws", "/ws/repos/repo/src/App.tsx");
    expect(ancestors).toEqual([
      "/ws",
      "/ws/repos",
      "/ws/repos/repo",
      "/ws/repos/repo/src",
      "/ws/repos/repo/src/App.tsx",
    ]);
  });

  it("returns only root when target does not start with root", () => {
    expect(buildAncestorPaths("/ws", "/other/file.ts")).toEqual(["/ws"]);
  });

  it("returns only root when target equals root", () => {
    expect(buildAncestorPaths("/ws", "/ws")).toEqual(["/ws"]);
  });
});

// ---------------------------------------------------------------------------
// findTaskForPath
// ---------------------------------------------------------------------------

describe("findTaskForPath", () => {
  const ws: WorkspaceSummary = {
    root: "/ws",
    epics: [
      {
        id: "E0001",
        slug: "epic-1",
        path: "/ws/epics/E0001",
        statusText: "In progress",
        tasks: [
          {
            id: "T001",
            slug: "task-1",
            path: "/ws/epics/E0001/T001",
            hasChecklist: true,
            latestVersion: "v1",
            statusText: "In progress",
            progressText: "50%",
            progressPercent: 50,
            lock: null,
          },
          {
            id: "T002",
            slug: "task-2",
            path: "/ws/epics/E0001/T002",
            hasChecklist: false,
            latestVersion: null,
            statusText: null,
            progressText: null,
            progressPercent: null,
            lock: null,
          },
        ],
      },
      {
        id: "E0002",
        slug: "epic-2",
        path: "/ws/epics/E0002",
        statusText: "Done",
        tasks: [
          {
            id: "T003",
            slug: "task-3",
            path: "/ws/epics/E0002/T003",
            hasChecklist: true,
            latestVersion: "v1",
            statusText: "Done",
            progressText: "100%",
            progressPercent: 100,
            lock: null,
          },
        ],
      },
    ],
    repos: [],
  };

  it("finds task by exact path", () => {
    const result = findTaskForPath(ws, "/ws/epics/E0001/T001");
    expect(result?.epic.id).toBe("E0001");
    expect(result?.task.id).toBe("T001");
  });

  it("finds task in second epic", () => {
    const result = findTaskForPath(ws, "/ws/epics/E0002/T003");
    expect(result?.task.id).toBe("T003");
  });

  it("returns null for unknown path", () => {
    expect(findTaskForPath(ws, "/ws/epics/E0001/T999")).toBeNull();
  });

  it("returns null for non-task path", () => {
    expect(findTaskForPath(ws, "/ws/epics/E0001")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// clamp
// ---------------------------------------------------------------------------

describe("clamp", () => {
  it("returns value within range", () => {
    expect(clamp(50, 0, 100)).toBe(50);
  });

  it("clamps below minimum", () => {
    expect(clamp(-10, 0, 100)).toBe(0);
  });

  it("clamps above maximum", () => {
    expect(clamp(200, 0, 100)).toBe(100);
  });

  it("returns minimum when value equals minimum", () => {
    expect(clamp(0, 0, 100)).toBe(0);
  });
});
