import { describe, it, expect } from "vitest";
import {
  computeFileWatchRoutes,
  type FileWatchEvent,
  type FileWatchRouterState,
} from "../features/workspace/domain/fileWatcherRoutes";
import type { OpenTab } from "../shared/editorTabs";

type ProjectFileTab = Extract<OpenTab, { kind: "project-file" }>;
type TaskArtifactTab = Extract<OpenTab, { kind: "task-artifact" }>;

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
    uiPrefs: { sidebarView: "tasks" },
    ...overrides,
  };
}

function diffState(overrides: Partial<FileWatchRouterState> = {}): FileWatchRouterState {
  return state({ ...overrides, uiPrefs: { sidebarView: "diff" } });
}

describe("migration identity watcher ownership", () => {
  it.each(["modified", "deleted"])("refreshes historical associations on %s", (subKind) => {
    const routes = computeFileWatchRoutes(
      fileEvent(`${ROOT}/.pivan/task-id-associations.json`, subKind),
      state(),
    );
    expect(routes.refreshWorkspaceSummary).toBe(true);
    expect(routes.requestLocalHarnessCheck).toBe(subKind !== "deleted");
  });
  it.each(["T0001-example", "T001-example", "T10000-example", "t0001-example"])(
    "scans %s instead of hiding invalid candidates",
    (name) => {
      const routes = computeFileWatchRoutes(
        dirEvent(`${ROOT}/epics/E0001-example/${name}`),
        state(),
      );
      expect(routes.refreshWorkspaceSummary).toBe(true);
      expect(routes.requestLocalHarnessCheck).toBe(true);
    },
  );
});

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
    refreshGitData: false,
    refreshDiffPath: null,
    reloadDirectory: null,
    requestLocalHarnessCheck: false,
  };
}

describe("computeFileWatchRoutes", () => {
  describe("file-changed", () => {
    it("sets refreshGitData for modified files", () => {
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/src/main.rs`), diffState()).refreshGitData,
      ).toBe(true);
    });

    it.each([
      ["node_modules", `${ROOT}/repohub-gui/node_modules/vite/dist/client.js`],
      [".git internals", `${ROOT}/.git/COMMIT_EDITMSG`],
      ["Rust target", `${ROOT}/repohub-gui/src-tauri/target/debug/Pivan`],
      ["frontend dist", `${ROOT}/repohub-gui/dist/index.html`],
      ["coverage", `${ROOT}/repohub-gui/coverage/lcov.info`],
      ["state log", `${ROOT}/.pivan-state-log/2026-05-29.jsonl`],
    ])("does NOT set refreshGitData for noisy path: %s", (_label, noisyPath) => {
      expect(computeFileWatchRoutes(fileEvent(noisyPath), state()).refreshGitData).toBe(false);
    });

    it("does NOT set refreshGitData for deleted files", () => {
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/scratch.noindex/notes.txt`, "deleted"), state())
          .refreshGitData,
      ).toBe(false);
    });

    it("still sets refreshTabs and refreshWorkspaceSummary for deleted files", () => {
      const checkPath = `${ROOT}/epics/E0001-sample/T0001-task/checklist.md`;
      const routes = computeFileWatchRoutes(
        fileEvent(checkPath, "deleted"),
        state({
          tabs: { byId: { "tab-1": artifactTab(checkPath) } },
        }),
      );
      expect(routes.refreshTabs).toBe(checkPath);
      expect(routes.refreshWorkspaceSummary).toBe(true);
      expect(routes.refreshGitData).toBe(false);
    });

    it("sets refreshTabs to the matched path when a project-file tab matches", () => {
      const s = state({ tabs: { byId: { "tab-1": projectTab(`${ROOT}/src/App.tsx`) } } });
      expect(computeFileWatchRoutes(fileEvent(`${ROOT}/src/App.tsx`), s).refreshTabs).toBe(
        `${ROOT}/src/App.tsx`,
      );
    });

    it("sets refreshTabs to the matched path when a task-artifact tab matches", () => {
      const checkPath = `${ROOT}/epics/E0001-sample/T0001-task/checklist.md`;
      const s = state({
        tabs: { byId: { "tab-1": artifactTab(checkPath) } },
      });
      expect(computeFileWatchRoutes(fileEvent(checkPath), s).refreshTabs).toBe(checkPath);
    });

    it("sets refreshDiffPath for git-diff tabs", () => {
      const path = `${ROOT}/src/App.tsx`;
      const s = state({ tabs: { byId: { "tab-1": gitDiffTab(path) } } });
      const routes = computeFileWatchRoutes(fileEvent(path), s);
      expect(routes.refreshTabs).toBe(null);
      expect(routes.refreshDiffPath).toBe(path);
    });

    it("sets refreshWorkspaceSummary only for summary-relevant task artifacts", () => {
      expect(
        computeFileWatchRoutes(
          fileEvent(`${ROOT}/epics/E0001-sample/T0001-task/checklist.md`),
          state(),
        ).refreshWorkspaceSummary,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(
          fileEvent(`${ROOT}/epics/E0001-sample/T0001-task/kanban.json`),
          state(),
        ).refreshWorkspaceSummary,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/epics/E0002-sample/T0005-task/plan.md`), state())
          .refreshWorkspaceSummary,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/epics/E0001-sample/T0001-task/trace.md`), state())
          .refreshWorkspaceSummary,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(
          fileEvent(`${ROOT}/epics/E0001-sample/T0001-task/friction.md`),
          state(),
        ).refreshWorkspaceSummary,
      ).toBe(false);
    });

    it.each(["changed", "deleted"] as const)(
      "invalidates successor display inputs on %s without requesting local CI",
      (kind) => {
        for (const path of [
          ".pivan/task-successors/ledger.json",
          "epics/E0001-sample/T0001-task/.lock",
          "epics/E0001-sample/T0001-task/tech-spec.md",
        ]) {
          const routes = computeFileWatchRoutes(fileEvent(`${ROOT}/${path}`, kind), state());
          expect(routes.refreshWorkspaceSummary).toBe(true);
          expect(routes.requestLocalHarnessCheck).toBe(false);
        }
      },
    );

    it("requests a local harness check for harness-state, skill, and workflow files", () => {
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/README.md`), state()).requestLocalHarnessCheck,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(
          fileEvent(`${ROOT}/epics/E0001-sample/T0001-task/checklist.md`),
          state(),
        ).requestLocalHarnessCheck,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/.agents/skills/rh-task/SKILL.md`), state())
          .requestLocalHarnessCheck,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/.github/workflows/harness.yaml`), state())
          .requestLocalHarnessCheck,
      ).toBe(true);
    });

    it("does not request local harness checks for deleted files during non-atomic edits", () => {
      expect(
        computeFileWatchRoutes(
          fileEvent(`${ROOT}/epics/E0001-sample/T0001-task/checklist.md`, "deleted"),
          state(),
        ).requestLocalHarnessCheck,
      ).toBe(false);
    });

    it("routes no watcher work for external repository source-file churn", () => {
      const repositoriesRoot = "/application support/repositories";
      const path = `${repositoriesRoot}/repohub-gui/src/App.tsx`;
      expect(
        computeFileWatchRoutes(
          fileEvent(path),
          diffState({
            tabs: { byId: { "tab-1": gitDiffTab(path) } },
            workspace: { summary: { root: ROOT, repositoriesRoot }, expandedPaths: [] },
          }),
        ),
      ).toEqual(noop());
    });

    it("routes no watcher work for legacy workspace-contained clones", () => {
      const path = `${ROOT}/repos/repohub-gui/src/App.tsx`;
      expect(
        computeFileWatchRoutes(
          fileEvent(path),
          diffState({
            tabs: { byId: { legacy: projectTab(path), diff: gitDiffTab(path) } },
            workspace: {
              summary: { root: ROOT },
              expandedPaths: [`${ROOT}/repos/repohub-gui/src`],
            },
          }),
        ),
      ).toEqual(noop());
    });

    it("does not request local harness checks for scratch churn", () => {
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/scratch.noindex/scratch.txt`), state())
          .requestLocalHarnessCheck,
      ).toBe(false);
    });

    it("sets refreshWorkspaceSummary for workspace and epic summary files", () => {
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/README.md`), state()).refreshWorkspaceSummary,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/epics/E0001-sample/epic.md`), state())
          .refreshWorkspaceSummary,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(fileEvent(`${ROOT}/epics/E0001-sample/INDEX.md`), state())
          .refreshWorkspaceSummary,
      ).toBe(true);
    });

    it("idle file (no tabs, non-epic) only sets refreshGitData while diff surface is live", () => {
      expect(computeFileWatchRoutes(fileEvent(`${ROOT}/src/lib.rs`), diffState())).toEqual({
        ...noop(),
        refreshGitData: true,
      });
    });

    it("does not refresh expensive git data when diff surface is not live", () => {
      expect(computeFileWatchRoutes(fileEvent(`${ROOT}/src/lib.rs`), state()).refreshGitData).toBe(
        false,
      );
    });

    it("does not reload an expanded parent for content-only writes to a known file", () => {
      const s = state({
        workspace: {
          summary: { root: ROOT },
          expandedPaths: [`${ROOT}/src`],
          directoryEntries: {
            [`${ROOT}/src`]: [{ path: `${ROOT}/src/lib.rs`, name: "lib.rs", isDirectory: false }],
          },
        } as never,
      });
      expect(computeFileWatchRoutes(fileEvent(`${ROOT}/src/lib.rs`), s).reloadDirectory).toBeNull();
    });

    it("reloads an expanded parent when a new file is not in the current listing", () => {
      const s = state({
        workspace: {
          summary: { root: ROOT },
          expandedPaths: [`${ROOT}/src`],
          directoryEntries: { [`${ROOT}/src`]: [] },
        } as never,
      });
      expect(computeFileWatchRoutes(fileEvent(`${ROOT}/src/new.rs`), s).reloadDirectory).toBe(
        `${ROOT}/src`,
      );
    });

    it("reloads parent directory for deleted files too", () => {
      const s = state({
        workspace: { summary: { root: ROOT }, expandedPaths: [`${ROOT}/scratch.noindex`] },
        uiPrefs: { sidebarView: "project", filesSubtab: "workspace" },
      });
      const routes = computeFileWatchRoutes(
        fileEvent(`${ROOT}/scratch.noindex/notes.txt`, "deleted"),
        s,
      );
      expect(routes.reloadDirectory).toBe(`${ROOT}/scratch.noindex`);
      expect(routes.refreshGitData).toBe(false);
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

    it("sets refreshWorkspaceSummary for summary-relevant dirs under epics/", () => {
      expect(
        computeFileWatchRoutes(dirEvent(`${ROOT}/epics`), state()).refreshWorkspaceSummary,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(dirEvent(`${ROOT}/epics/E0001-sample`), state())
          .refreshWorkspaceSummary,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(dirEvent(`${ROOT}/epics/E0001-sample/T0001-task`), state())
          .refreshWorkspaceSummary,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(dirEvent(`${ROOT}/epics/E0001-sample/T0001-task/v1`), state())
          .refreshWorkspaceSummary,
      ).toBe(false);
    });

    it("refreshes workspace summary when an external canonical repository directory changes", () => {
      const repositoriesRoot = "/application support/repositories";
      const s = state({
        workspace: { summary: { root: ROOT, repositoriesRoot }, expandedPaths: [] },
      });
      expect(computeFileWatchRoutes(dirEvent(repositoriesRoot), s).refreshWorkspaceSummary).toBe(
        true,
      );
      expect(
        computeFileWatchRoutes(dirEvent(`${repositoriesRoot}/repohub-gui`), s)
          .refreshWorkspaceSummary,
      ).toBe(true);
      expect(
        computeFileWatchRoutes(dirEvent(`${repositoriesRoot}/repohub-gui/src`), s)
          .refreshWorkspaceSummary,
      ).toBe(false);
    });

    it("does NOT set refreshWorkspaceSummary for non-epics dirs", () => {
      expect(computeFileWatchRoutes(dirEvent(ROOT), state()).refreshWorkspaceSummary).toBe(false);
      expect(
        computeFileWatchRoutes(dirEvent(`${ROOT}/repos`), state()).refreshWorkspaceSummary,
      ).toBe(false);
      expect(
        computeFileWatchRoutes(dirEvent(`${ROOT}/scratch.noindex`), state())
          .refreshWorkspaceSummary,
      ).toBe(false);
    });

    it("combines reloadDirectory + refreshWorkspaceSummary for expanded epics dir", () => {
      const s = state({ workspace: { summary: { root: ROOT }, expandedPaths: [`${ROOT}/epics`] } });
      expect(computeFileWatchRoutes(dirEvent(`${ROOT}/epics`), s)).toEqual({
        ...noop(),
        refreshWorkspaceSummary: true,
        requestLocalHarnessCheck: true,
        reloadDirectory: `${ROOT}/epics`,
      });
    });

    it("reloads parent when a new subdirectory is created inside an expanded dir", () => {
      const s = state({
        workspace: { summary: { root: ROOT }, expandedPaths: [`${ROOT}/scratch.noindex`] },
        uiPrefs: { sidebarView: "project", filesSubtab: "workspace" },
      });
      expect(
        computeFileWatchRoutes(dirEvent(`${ROOT}/scratch.noindex/newfolder`), s).reloadDirectory,
      ).toBe(`${ROOT}/scratch.noindex`);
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
