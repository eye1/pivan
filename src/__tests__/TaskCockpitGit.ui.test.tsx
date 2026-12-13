import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TaskCockpitGitStateTab } from "../features/cockpit/ui/TaskCockpitGitStateTab";
import { readGitComparisonFile, readGitHeadFile } from "../services/git";
import type { GitComparison, GitRepoStatus } from "../shared/git";
import {
  createTestStore,
  makeKanbanMetadata,
  makeLiveCockpitTab,
  makeTaskSummary,
} from "./factories";
import { makeCockpitStore, renderTaskCockpit } from "./factories/taskCockpit";
import { renderWithProviders } from "./test-utils";

const shell = await vi.hoisted(async () =>
  (await import("./factories/piSessionShellMocks")).createPiSessionShellMock(),
);
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));
const workspace = await vi.hoisted(async () =>
  (await import("./factories/workspaceMocks")).createWorkspaceMocks(),
);
vi.mock("../services/workspace", async (original) => ({
  ...(await original<typeof import("../services/workspace")>()),
  ...workspace.mocks,
  listTaskScreenshots: async () => [],
}));

const comparison = (root: string): GitComparison => ({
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
  branchEntries: ["src/App.tsx", "src/NewFile.tsx"].map((path) => ({
    path,
    oldPath: null,
    status: "M",
    scope: "branch",
  })),
  localEntries: [],
  branchLimited: false,
  localLimited: false,
  observedAt: 1,
});
vi.mock("../services/git", async (original) => ({
  ...(await original<typeof import("../services/git")>()),
  observeGitComparison: vi.fn(async (root: string) => comparison(root)),
  observeLocalGitComparison: vi.fn(async (root: string) => ({
    ...comparison(root),
    target: null,
    branchEntries: [],
    branchError: "Branch validation pending",
  })),
  readGitComparisonFile: vi.fn(async () => ({
    original: "base",
    modified: "committed",
    notice: null,
  })),
  readGitHeadFile: vi.fn(),
}));

it.each([
  ["loading", "Loading task git state"],
  ["no-task-repos", "No task repository metadata"],
  ["no-match", "No matching task git root"],
] as const)("shows the %s Git empty state with a refresh action", (status, title) => {
  renderWithProviders(
    <TaskCockpitGitStateTab
      view={
        status === "no-match"
          ? { status, changedFileCount: 0, repos: [], repoLabels: ["pivan"] }
          : { status, changedFileCount: 0, repos: [] }
      }
      taskPath="/ws/task"
      roots={[]}
      onRevealFile={vi.fn()}
    />,
  );
  expect(screen.getAllByText(title)[0]).toBeVisible();
  expect(screen.queryByLabelText("Matched git roots")).toBeNull();
  expect(screen.getByRole("button", { name: "Refresh Git" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: /Committed \(0\)/ })).toBeNull();
});

it.each([1, 2])(
  "keeps %i task Git roots and their diff selection separate from global Git",
  async (count) => {
    vi.clearAllMocks();
    const repos: GitRepoStatus[] = Array.from({ length: count }, (_, n) => ({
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
      files: ["src/App.tsx", "src/NewFile.tsx"].map((path) => ({
        path: `/repo-${n}/${path}`,
        repoRelativePath: path,
        status: "M",
      })),
    }));
    const task = makeTaskSummary({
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
    const liveTab = makeLiveCockpitTab();
    const unrelated = "/outside/src/Outside.ts";
    const store = makeCockpitStore({
      task,
      state: {
        git: {
          ...defaults.git,
          allReposGitStatus: repos,
          inventory: { statuses: repos, phase: "ready", error: null },
          selectedDiffPath: unrelated,
          diffOriginalContent: "outside before",
          diffModifiedContent: "outside after",
        },
        tabs: { ...defaults.tabs, activeTabId: liveTab.id },
      },
    });
    const { container } = renderTaskCockpit(store);
    const gitTab = screen.getByRole("button", { name: /^Git/ });
    await waitFor(() => expect(gitTab).toHaveAccessibleName(`Git ${count * 2}`));
    expect(gitTab).toHaveTextContent(`🌿Git${count * 2}`);
    expect(container.querySelector(".task-cockpit-git-state-tab")).toBeNull();
    expect(readGitComparisonFile).not.toHaveBeenCalled();
    fireEvent.click(gitTab);
    expect(screen.queryByText(/Outside\.ts|outside after/i)).toBeNull();
    expect(readGitHeadFile).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getAllByRole("heading", { name: "Committed (2)" })).toHaveLength(count),
    );
    const navigator = within(container.querySelector<HTMLElement>(".task-cockpit-git-repos")!);
    expect(navigator.getAllByText(/Conflicts: Unknown/)).toHaveLength(count);
    expect(container.querySelectorAll(".task-cockpit-comparison-repo")).toHaveLength(count);
    expect(screen.queryByLabelText(/Matched git roots|Commit actions/i)).toBeNull();
    expect(
      screen.queryByText(
        /git changed files across|Pick a changed file|^Read-only$|Outside\.ts|outside after/i,
      ),
    ).toBeNull();
    expect(container.querySelector(".diff-file-row.active")).toHaveAccessibleName(
      /^src\/App\.tsx · /,
    );

    const file = navigator.getAllByRole("button", { name: /^src\/NewFile.tsx ·/ })[0];
    fireEvent.click(file);
    await waitFor(() =>
      expect(Object.values(store.getState().git.comparisonContexts)[0].content?.modified).toBe(
        "committed",
      ),
    );
    const selections = () => Object.values(store.getState().git.comparisonContexts)[0];
    expect(selections().selected).toMatchObject({
      root: repos[0].repoRoot,
      entry: { path: "src/NewFile.tsx" },
    });
    expect(store.getState().git.selectedDiffPath).toBe(unrelated);
    expect(readGitHeadFile).not.toHaveBeenCalled();
    expect(store.getState().tabs.activeTabId).toBe(liveTab.id);
    expect(Object.keys(store.getState().tabs.byId).some((id) => id.startsWith("git-diff:"))).toBe(
      false,
    );

    const viewer = screen.getByTestId("cockpit-git-read-only-diff-viewer");
    viewer.scrollTop = 120;
    viewer.scrollLeft = 45;
    fireEvent.click(screen.getByRole("button", { name: "Plan" }));
    expect(selections().active).toBe(true);
    fireEvent.click(gitTab);
    expect(screen.getByTestId("cockpit-git-read-only-diff-viewer")).toBe(viewer);
    expect([viewer.scrollTop, viewer.scrollLeft]).toEqual([120, 45]);
    expect(selections().selected?.root).toBe(repos[0].repoRoot);
    fireEvent.click(screen.getAllByRole("button", { name: /Reveal src\/App\.tsx in Files/i })[0]);
    await waitFor(() =>
      expect(store.getState().workspace.projectSelectedPath).toBe(
        `${repos[0].repoRoot}/src/App.tsx`,
      ),
    );
  },
);
