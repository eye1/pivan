import { describe, it, expect } from "vitest";
import {
  computeFileWatchRoutes,
  type FileWatchEvent,
  type FileWatchRouterState,
} from "../store/fileWatcherRoutes";
import type { OpenTab, ProjectFileTab, TaskArtifactTab } from "../types";

const ROOT = "/ws";

function projectTab(path: string): ProjectFileTab {
  return {
    id: `tab-${path}`,
    path,
    kind: "project-file",
    content: "content",
    savedContent: "content",
    isDirty: false,
    isReadOnly: false,
    isImage: false,
    imageUrl: null,
    name: path.split("/").pop() ?? "file",
    language: "typescript",
    isMarkdown: false,
  };
}

function artifactTab(path: string): TaskArtifactTab {
  return {
    id: `tab-${path}`,
    path,
    kind: "task-artifact",
    content: "content",
    savedContent: "content",
    isDirty: false,
    isReadOnly: true,
    isImage: false,
    imageUrl: null,
    name: path.split("/").pop() ?? "file",
    language: "markdown",
    isMarkdown: true,
  };
}

function gitDiffTab(path: string): OpenTab {
  return {
    id: `tab-${path}`,
    path,
    kind: "git-diff",
    content: "diff",
    savedContent: "diff",
    isDirty: false,
    isReadOnly: true,
    isImage: false,
    imageUrl: null,
    name: path.split("/").pop() ?? "file",
    language: "diff",
    isMarkdown: false,
  };
}

function state(overrides: Partial<FileWatchRouterState> = {}): FileWatchRouterState {
  return {
    tabs: { byId: {} },
    workspace: { summary: { root: ROOT }, expandedPaths: [] },
    ...overrides,
  };
}

function fileEvent(path: string, subKind = "modified"): FileWatchEvent {
  return { kind: "file-changed", path, subKind };
}

function dirEvent(path: string): FileWatchEvent {
  return { kind: "directory-changed", path, subKind: "modified" };
}

function noop() {
  return {
    refreshTabs: null,
    refreshWorkspaceSummary: false,
    refreshGitStatus: false,
    reloadDirectory: null,
  };
}

describe("computeFileWatchRoutes", () => {
  describe("file-changed", () => {
    it("sets refreshGitStatus for modified files", () => {
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/src/main.rs`), state()).refreshGitStatus,
      ).toBe(true);
    });

    it("does NOT set refreshGitStatus for deleted files", () => {
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/tmp/notes.txt`, "deleted"), state())
          .refreshGitStatus,
      ).toBe(false);
    });

    it("still sets refreshTabs and refreshWorkspaceSummary for deleted files", () => {
      const checkPath = `${ROOT}/epics/E0001/T001/v1/checklist.md`;
      const routes = computeFileWatchRoutes(
        fileEvent(checkPath, "deleted"),
        state({
          tabs: { byId: { "tab-1": artifactTab(checkPath) } },
        }),
      );
      expect(routes.refreshTabs).toBe(checkPath);
      expect(routes.refreshWorkspaceSummary).toBe(true);
      expect(routes.refreshGitStatus).toBe(false);
    });

    it("sets refreshTabs to the matched path when a project-file tab matches", () => {
      const s = state({ tabs: { byId: { "tab-1": projectTab(`${ROOT}/src/App.tsx`) } } });
      expect(computeFileWatchRoutes(fileEvent(`${ROOT}/src/App.tsx`), s).refreshTabs).toBe(
        `${ROOT}/src/App.tsx`,
      );
    });

    it("sets refreshTabs to the matched path when a task-artifact tab matches", () => {
      const checkPath = `${ROOT}/epics/E0001/T001/v1/checklist.md`;
      const s = state({
        tabs: { byId: { "tab-1": artifactTab(checkPath) } },
      });
      expect(computeFileWatchRoutes(fileEvent(checkPath), s).refreshTabs).toBe(checkPath);
    });

    it("does NOT set refreshTabs for git-diff tabs", () => {
      const s = state({ tabs: { byId: { "tab-1": gitDiffTab(`${ROOT}/src/App.tsx`) } } });
      expect(computeFileWatchRoutes(fileEvent(`${ROOT}/src/App.tsx`), s).refreshTabs).toBe(null);
    });

    it("sets refreshWorkspaceSummary for *checklist.md|plan.md|trace.md inside epics/", () => {
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/epics/E0001/T001/v1/checklist.md`), state())
          .refreshWorkspaceSummary,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/epics/E0002/T005/v1/plan.md`), state())
          .refreshWorkspaceSummary,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/epics/E0001/T001/v1/trace.md`), state())
          .refreshWorkspaceSummary,
      ).toBe(true);
    });

    it("does NOT set refreshWorkspaceSummary for non-epic files", () => {
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/README.md`), state()).refreshWorkspaceSummary,
      ).toBe(false);
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/epics/E0001/epic.md`), state())
          .refreshWorkspaceSummary,
      ).toBe(false);
    });

    it("idle file (no tabs, non-epic) only sets refreshGitStatus", () => {
      expect(computeFileWatchRoutes(fileEvent(`${ROOT}/src/lib.rs`), state())).toEqual({
        ...noop(),
        refreshGitStatus: true,
      });
    });

    it("reloads parent directory when it is expanded", () => {
      const s = state({ workspace: { summary: { root: ROOT }, expandedPaths: [`${ROOT}/src`] } });
      expect(computeFileWatchRoutes(fileEvent(`${ROOT}/src/lib.rs`), s).reloadDirectory).toBe(
        `${ROOT}/src`,
      );
    });

    it("reloads parent directory for deleted files too", () => {
      const s = state({ workspace: { summary: { root: ROOT }, expandedPaths: [`${ROOT}/tmp`] } });
      const routes = computeFileWatchRoutes(fileEvent(`${ROOT}/tmp/notes.txt`, "deleted"), s);
      expect(routes.reloadDirectory).toBe(`${ROOT}/tmp`);
      expect(routes.refreshGitStatus).toBe(false);
    });
  });

  describe("directory-changed", () => {
    it("is noop for non-expanded, non-root-child dirs", () => {
      expect(computeFileWatchRoutes(dirEvent(`${ROOT}/some/random/dir`), state())).toEqual(noop());
    });

    it("sets reloadDirectory when expanded", () => {
      const s = state({
        workspace: { summary: { root: ROOT }, expandedPaths: [`${ROOT}/epics/E0001`] },
      });
      expect(computeFileWatchRoutes(dirEvent(`${ROOT}/epics/E0001`), s).reloadDirectory).toBe(
        `${ROOT}/epics/E0001`,
      );
    });

    it("sets refreshWorkspaceSummary for dirs under epics/", () => {
      expect(
        computeFileWatchRoutes(dirEvent(`${ROOT}/epics`), state()).refreshWorkspaceSummary,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(dirEvent(`${ROOT}/epics/E0001`), state()).refreshWorkspaceSummary,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(dirEvent(`${ROOT}/epics/E0001/v1`), state()).refreshWorkspaceSummary,
      ).toBe(true);
    });

    it("does NOT set refreshWorkspaceSummary for non-epics dirs", () => {
      expect(computeFileWatchRoutes(dirEvent(ROOT), state()).refreshWorkspaceSummary).toBe(false);
      expect(
        computeFileWatchRoutes(dirEvent(`${ROOT}/repos`), state()).refreshWorkspaceSummary,
      ).toBe(false);
      expect(
        computeFileWatchRoutes(dirEvent(`${ROOT}/tmp`), state()).refreshWorkspaceSummary,
      ).toBe(false);
    });

    it("combines reloadDirectory + refreshWorkspaceSummary for expanded epics dir", () => {
      const s = state({ workspace: { summary: { root: ROOT }, expandedPaths: [`${ROOT}/epics`] } });
      expect(computeFileWatchRoutes(dirEvent(`${ROOT}/epics`), s)).toEqual({
        ...noop(),
        refreshWorkspaceSummary: true,
        reloadDirectory: `${ROOT}/epics`,
      });
    });

    it("reloads parent when a new subdirectory is created inside an expanded dir", () => {
      const s = state({ workspace: { summary: { root: ROOT }, expandedPaths: [`${ROOT}/tmp`] } });
      expect(computeFileWatchRoutes(dirEvent(`${ROOT}/tmp/newfolder`), s).reloadDirectory).toBe(
        `${ROOT}/tmp`,
      );
    });
  });

  describe("edge cases", () => {
    it("ignores false-positive /epics/ in repo names", () => {
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/repos/epics-backend/src/main.rs`), state())
          .refreshWorkspaceSummary,
      ).toBe(false);
    });

    it("handles null workspace summary", () => {
      expect(
        computeFileWatchRoutes(
          dirEvent(`${ROOT}/epics`),
          state({ workspace: { summary: null, expandedPaths: [] } }),
        ),
      ).toEqual(noop());
    });
  });
});
