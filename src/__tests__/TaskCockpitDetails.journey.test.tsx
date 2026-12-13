import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { userTaskOpened } from "../features/workspace/state/selectionSlice";
import { readWorkspaceFile } from "../services/workspace";
import {
  createTestStore,
  makeCiMonitorRecord,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories";
import { makeCockpitStore, renderTaskCockpit } from "./factories/taskCockpit";

const shell = await vi.hoisted(async () =>
  (await import("./factories/piSessionShellMocks")).createPiSessionShellMock(),
);
vi.mock("../features/session-launch/hooks/usePiSessionShell", async (original) => ({
  ...(await original<typeof import("../features/session-launch/hooks/usePiSessionShell")>()),
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));
const workspace = await vi.hoisted(async () =>
  (await import("./factories/workspaceMocks")).createWorkspaceMocks({
    readWorkspaceFile: async () => "# Checklist",
  }),
);
vi.mock("../services/workspace", async (original) => ({
  ...(await original<typeof import("../services/workspace")>()),
  ...workspace.mocks,
  getPivanWorktreeRootInfo: async () => ({ root: "/app/worktrees" }),
  listTaskScreenshots: async () => [],
}));

vi.mock("../services/git", async (original) => ({
  ...(await original<typeof import("../services/git")>()),
  listAllGitChanges: async () => [],
}));

it("opens the live task's checklist from Details, not the sidebar task's", async () => {
  const task = makeTaskSummary({
    goalText: "The live task's brief.",
    kanban: makeKanbanMetadata({
      repositories: [
        {
          name: "pivan",
          baseBranch: "main",
          featureBranch: "task-branch",
          deployTarget: null,
          pullRequests: [],
        },
      ],
    }),
  });
  const sidebar = makeTaskSummary({
    id: "T0999",
    slug: "different",
    path: "/ws/T0999",
    goalText: "Wrong brief",
  });
  const defaults = createTestStore().getState();
  const store = makeCockpitStore({
    task,
    state: {
      workspace: { ...defaults.workspace, summary: makePivanWorkspaceWithTasks([task, sidebar]) },
      ciMonitor: {
        ...defaults.ciMonitor,
        recordsByTaskPath: {
          [task.path]: makeCiMonitorRecord({
            taskPath: task.path,
            state: "passed",
            summary: "11 checks passed",
          }),
        },
      },
    },
  });
  store.dispatch(userTaskOpened({ epicId: "E0007", taskPath: sidebar.path }));
  renderTaskCockpit(store);
  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  const detail = within(screen.getByLabelText("Cockpit task detail"));
  expect(detail.getByLabelText("Cockpit task detail content")).toHaveClass(
    "kanban-detail-content-cockpit",
  );
  expect(detail.getByText(task.goalText!)).toBeVisible();
  expect(detail.getByRole("group", { name: "CI monitor" })).toHaveTextContent("11 checks passed");
  expect(detail.queryByText(sidebar.goalText!)).toBeNull();
  expect(screen.getByText(`${task.id} — ${task.slug}`)).toBeVisible();
  expect(detail.queryByRole("button", { name: "Open cockpit" })).toBeNull();
  const branches = within(detail.getByLabelText("Repository branch context"));
  expect(await branches.findByText("Task worktree unavailable")).toBeVisible();
  fireEvent.click(detail.getByRole("button", { name: "Checklist" }));
  await waitFor(() => expect(readWorkspaceFile).toHaveBeenCalledWith(`${task.path}/checklist.md`));
});
