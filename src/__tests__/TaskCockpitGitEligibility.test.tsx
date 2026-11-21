import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import type { GitComparison, GitRepoStatus } from "../shared/git";
import { renderWithProviders } from "./test-utils";
import { cockpitTabLabels } from "./factories/cockpitTabLabels";
import {
  createTestStore,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";

const workspace = await vi.hoisted(async () => {
  const { createWorkspaceMocks } = await import("./factories/workspaceMocks");
  return createWorkspaceMocks({ readWorkspaceFile: async () => "" });
});
const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock();
});
const gitServiceMocks = vi.hoisted(() => ({
  observeGitComparison: vi.fn(),
  readGitComparisonFile: vi.fn(),
}));
vi.mock("../services/workspace", () => ({
  ...workspace.mocks,
  listTaskScreenshots: vi.fn(async () => []),
}));
vi.mock("../services/git", () => ({
  observeGitComparison: (root: string) => gitServiceMocks.observeGitComparison(root),
  observeLocalGitComparison: (root: string) => gitServiceMocks.observeGitComparison(root),
  readGitComparisonFile: () => gitServiceMocks.readGitComparisonFile(),
  listAllGitChanges: vi.fn(async () => []),
}));
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({
  PiSessionHarnessDock: () => <div data-testid="pi-session-harness-dock" />,
}));

const BRANCH = "e0007-t0347-cockpit-details-tab-kanban-reuse";

function makeGitRepoStatus(): GitRepoStatus {
  return {
    repoRoot: `/worktrees/repohub-gui/${BRANCH}`,
    displayName: `repohub-gui / ${BRANCH}`,
    rootKind: "feature-worktree",
    rootKindLabel: "Feature worktree",
    repoName: "repohub-gui",
    worktreeName: BRANCH,
    branch: BRANCH,
    upstream: "origin/main",
    aheadBy: 1,
    behindBy: 0,
    files: [
      {
        path: `/worktrees/repohub-gui/${BRANCH}/src/App.tsx`,
        repoRelativePath: "src/App.tsx",
        status: "M",
      },
    ],
  } as GitRepoStatus;
}

function renderCockpit(overrides: {
  workspace: ReturnType<typeof makePivanWorkspaceWithTasks>;
  taskPath: string;
  panel: string;
}) {
  const defaults = createTestStore().getState();
  const status = makeGitRepoStatus();
  const store = createTestStore({
    harness: { ...defaults.harness, liveCockpitSessionId: 1, piRpcSessionIds: [] },
    sessions: {
      ...defaults.sessions,
      byId: {
        "1": {
          ...defaults.sessions.byId["1"],
          taskPath: overrides.taskPath,
          cockpitChecklistPath: `${overrides.taskPath}/checklist.md`,
          cockpitChecklistContent: "# Test Checklist",
          cockpitDiffSelection: null,
        },
      },
    },
    workspace: { ...defaults.workspace, summary: overrides.workspace },
    git: {
      ...defaults.git,
      allReposGitStatus: [status],
      inventory: { statuses: [status], phase: "ready", error: null },
    },
    uiPrefs: { ...defaults.uiPrefs, activeCockpitRailPanel: overrides.panel, cockpitVisible: true },
  } as Parameters<typeof createTestStore>[0]);
  return { ...renderWithProviders(<TaskCockpitPane />, { store }), store };
}

beforeEach(() => {
  vi.clearAllMocks();
  gitServiceMocks.observeGitComparison.mockImplementation(
    async (root: string): Promise<GitComparison> =>
      ({
        root,
        branch: BRANCH,
        head: "a".repeat(40),
        target: null,
        metadataPaths: [],
        branchError: null,
        branchEntries: [],
        localEntries: [],
        branchLimited: false,
        localLimited: false,
        observedAt: 1,
      }) as GitComparison,
  );
});
afterEach(cleanup);

describe("TaskCockpitPane — Git eligibility from a recorded feature branch", () => {
  const taskPath = "/ws/epics/E0007/T0347-cockpit-details-tab-kanban-reuse";
  const withRepositories = (
    repositories: { featureBranch: string | null | undefined; baseBranch?: string }[] | null,
  ) =>
    makeTaskSummary({
      id: "T0347",
      slug: "cockpit-details-tab-kanban-reuse",
      path: taskPath,
      kanban: repositories
        ? makeKanbanMetadata({
            repositories: repositories.map((repo) => ({
              name: "repohub-gui",
              baseBranch: repo.baseBranch ?? "main",
              featureBranch: repo.featureBranch as string,
              deployTarget: null,
              pullRequests: [],
            })),
          })
        : undefined,
    });
  const renderTask = (task: ReturnType<typeof makeTaskSummary>, panel = "git") =>
    renderCockpit({
      workspace: makePivanWorkspaceWithTasks([task]),
      taskPath: task.path,
      panel,
    });

  it.each([
    ["no Kanban metadata", null],
    ["no repositories", []],
    ["a null branch", [{ featureBranch: null }]],
    ["an empty branch", [{ featureBranch: "" }]],
    ["a whitespace branch", [{ featureBranch: "   " }]],
  ])(
    "hides Git, shows Session and activates no comparison work with %s",
    async (_label, repositories) => {
      // Matching roots and a dirty global inventory exist: they are not eligibility.
      const { store } = renderTask(withRepositories(repositories), "git");

      expect(screen.queryByRole("button", { name: /^Git/ })).toBeNull();
      expect(cockpitTabLabels()).not.toContain("Git");
      expect(screen.getByRole("button", { name: /Session/ })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(document.querySelector(".tab-git")).toBeNull();
      expect(document.querySelector(".task-cockpit-git-state-tab")).toBeNull();
      expect(screen.queryByLabelText("Git comparison activity")).toBeNull();
      expect(store.getState().git.comparisonContexts).toEqual({});
      expect(gitServiceMocks.readGitComparisonFile).not.toHaveBeenCalled();
      // The stored selection is an input and is never rewritten.
      expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("git");
    },
  );

  it("offers Git, in its existing position, when any repository records a branch", async () => {
    renderTask(
      withRepositories([{ featureBranch: "" }, { featureBranch: "feature/a" }]),
      "session",
    );
    const tabs = cockpitTabLabels();
    expect(tabs.indexOf("Git")).toBe(tabs.indexOf("Diff") + 1);
    expect(tabs.indexOf("Debug")).toBe(tabs.indexOf("Git") + 1);
    expect(screen.getByRole("button", { name: /^Git/ })).toBeTruthy();
  });

  it("shows eligible Git as unavailable rather than hiding it when no root matches", async () => {
    const task = withRepositories([{ featureBranch: "no-such-branch" }]);
    renderTask(task, "git");
    expect(screen.getByRole("button", { name: /^Git/ })).toBeTruthy();
    expect(document.querySelector(".tab-git")).toBeTruthy();
    expect(screen.getAllByText("No matching task git root").length).toBeGreaterThan(0);
  });

  it("projects branch arrival and removal immediately, resolving the same saved Git input", async () => {
    const { store } = renderTask(withRepositories([{ featureBranch: null }]), "git");
    expect(screen.queryByRole("button", { name: /^Git/ })).toBeNull();
    expect(document.querySelector(".tab-git")).toBeNull();

    act(() => {
      store.dispatch(
        summaryRefreshed(
          makePivanWorkspaceWithTasks([withRepositories([{ featureBranch: BRANCH }])]),
        ),
      );
    });
    const gitTab = await screen.findByRole("button", { name: /^Git/ });
    expect(gitTab).toHaveAttribute("aria-pressed", "true");
    expect(document.querySelector(".tab-git:not([hidden])")).toBeTruthy();
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("git");

    act(() => {
      store.dispatch(
        summaryRefreshed(makePivanWorkspaceWithTasks([withRepositories([{ featureBranch: "" }])])),
      );
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Git/ })).toBeNull());
    expect(document.querySelector(".tab-git")).toBeNull();
    expect(screen.getByRole("button", { name: /Session/ })).toHaveAttribute("aria-pressed", "true");
  });
});
