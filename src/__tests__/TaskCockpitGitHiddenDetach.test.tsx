import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { renderWithProviders } from "./test-utils";
import {
  createTestStore,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories";
import { observeGitComparison, observeLocalGitComparison } from "../services/git";
import type { GitComparison, GitRepoStatus } from "../shared/git";

const workspace = await vi.hoisted(async () => {
  const { createWorkspaceMocks } = await import("./factories/workspaceMocks");
  return createWorkspaceMocks();
});
const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock();
});
vi.mock("../services/workspace", () => ({
  ...workspace.mocks,
  listTaskScreenshots: vi.fn(async () => []),
}));
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({
  PiSessionHarnessDock: () => <div data-testid="retained-session-dock" />,
}));
vi.mock("../features/cockpit/hooks/useCockpitAutoSelect", () => ({
  useCockpitAutoSelect: vi.fn(),
}));
vi.mock("../services/git", async (original) => ({
  ...(await original<typeof import("../services/git")>()),
  observeGitComparison: vi.fn(async (root: string): Promise<GitComparison> => ({
    root,
    branch: "feature",
    head: "a".repeat(40),
    target: {
      repository: "fixture/repo",
      reference: "refs/remotes/origin/main",
      source: "PR #1",
      confirmed: true,
      sha: "b".repeat(40),
      mergeBase: "c".repeat(40),
    },
    metadataPaths: [],
    branchError: null,
    branchEntries: [{ path: "src/a.ts", oldPath: null, status: "M", scope: "branch" }],
    localEntries: [],
    branchLimited: false,
    localLimited: false,
    observedAt: 1,
  })),
  observeLocalGitComparison: vi.fn(),
  readGitComparisonFile: vi.fn(async () => ({
    original: "before",
    modified: "accepted",
    notice: null,
  })),
}));

beforeEach(() => {
  workspace.reset();
  shell.reset();
  vi.mocked(observeLocalGitComparison).mockImplementation(async (root, base) => {
    const value = await vi.mocked(observeGitComparison).getMockImplementation()!(root, base, false);
    return { ...value, target: null, branchEntries: [], branchError: "Branch validation pending" };
  });
  // Modeled geometry only; actual hidden offsets are separately proven in WebKit.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function (
    this: HTMLElement,
  ) {
    return (this.closest("[hidden]")
      ? []
      : [new DOMRect(0, 0, 500, 500)]) as unknown as DOMRectList;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([1, 2])(
  "restores a hidden keyed task review through the real retained wrapper with %i roots",
  async (rootCount) => {
    const repos: GitRepoStatus[] = Array.from({ length: rootCount }, (_, n) => ({
      repoRoot: `/repo-${n}`,
      displayName: `repo-${n}`,
      rootKind: "feature-worktree",
      rootKindLabel: "Feature worktree",
      repoName: `repo-${n}`,
      worktreeName: "feature",
      branch: "feature",
      upstream: "origin/main",
      aheadBy: 1,
      behindBy: 0,
      files: [],
    }));
    const task = makeTaskSummary({
      path: "/ws/epics/E0005-pivan/T1660-fixture",
      kanban: makeKanbanMetadata({
        repositories: repos.map((repo) => ({
          name: repo.repoName!,
          baseBranch: "main",
          featureBranch: "feature",
          deployTarget: null,
          pullRequests: [],
        })),
      }),
    });
    const defaults = createTestStore().getState();
    const { store } = renderWithProviders(<TaskCockpitPane />, {
      preloadedState: {
        workspace: { ...defaults.workspace, summary: makePivanWorkspaceWithTasks([task]) },
        harness: { ...defaults.harness, liveCockpitSessionId: 1 },
        sessions: {
          ...defaults.sessions,
          byId: {
            1: {
              taskPath: task.path,
              cockpitDiffSelection: null,
              cockpitChecklistPath: null,
              cockpitChecklistContent: "",
              cockpitTracePath: null,
              cockpitTraceContent: null,
              cockpitFrictionPath: null,
              cockpitFrictionContent: null,
              cockpitPlanPath: null,
              cockpitPlanContent: null,
              cockpitTechSpecPath: null,
              cockpitTechSpecContent: null,
            },
          },
        },
        git: {
          ...defaults.git,
          allReposGitStatus: repos,
          inventory: { statuses: repos, phase: "ready", error: null },
        },
        uiPrefs: { ...defaults.uiPrefs, activeCockpitRailPanel: "git", cockpitVisible: true },
      },
    });
    const choices = await screen.findAllByRole("button", { name: "src/a.ts · Merge-base → HEAD" });
    fireEvent.click(choices[0]);
    const initial = await screen.findByTestId("cockpit-git-read-only-diff-viewer");
    const list = document.querySelector<HTMLElement>(".task-cockpit-git-repos")!;
    const dock = screen.getByTestId("retained-session-dock");
    for (const [node, key, offset] of [
      [list, "scrollTop", 90],
      [initial, "scrollTop", 120],
      [initial, "scrollLeft", 45],
    ] as const) {
      let value: number = offset;
      Object.defineProperty(node, key, {
        configurable: true,
        get: () => (node.closest("[hidden]") ? 0 : value),
        set: (next: number) => {
          value = next;
        },
      });
    }
    fireEvent.scroll(list);
    fireEvent.scroll(initial);
    fireEvent.click(screen.getByRole("button", { name: /^Diff/i }));
    expect([list.scrollTop, initial.scrollTop, initial.scrollLeft]).toEqual([0, 0, 0]);
    expect(screen.getByTestId("retained-session-dock")).toBe(dock);
    act(() => {
      store.dispatch({
        type: "sessions/taskRemembered",
        payload: { sessionId: 1, taskPath: "/ws/other-task" },
      });
    });
    expect(screen.queryByTestId("cockpit-git-read-only-diff-viewer")).toBeNull();
    act(() => {
      store.dispatch({
        type: "sessions/taskRemembered",
        payload: { sessionId: 1, taskPath: task.path },
      });
    });
    expect(screen.queryByTestId("cockpit-git-read-only-diff-viewer")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Git/i }));
    const returned = screen.getByTestId("cockpit-git-read-only-diff-viewer");
    expect(returned).not.toBe(initial);
    expect(returned.textContent).toContain("accepted");
    expect([
      document.querySelector<HTMLElement>(".task-cockpit-git-repos")!.scrollTop,
      returned.scrollTop,
      returned.scrollLeft,
    ]).toEqual([90, 120, 45]);
    expect(screen.getByTestId("retained-session-dock")).toBe(dock);
  },
);
