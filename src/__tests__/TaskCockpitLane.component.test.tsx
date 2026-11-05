import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen } from "@testing-library/react";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { deriveKanbanCards, getKanbanLaneTitle } from "../features/kanban/model/kanbanBoard";
import type { TaskSummary } from "../types";
import {
  createTestStore,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { renderWithProviders } from "./test-utils";

const workspace = await vi.hoisted(async () => {
  const { createWorkspaceMocks } = await import("./factories/workspaceMocks");
  return createWorkspaceMocks({ readWorkspaceFile: async () => "" });
});
const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock();
});
vi.mock("../services/workspace", () => ({
  ...workspace.mocks,
  listTaskScreenshots: vi.fn(async () => []),
  readTaskScreenshot: vi.fn(async () => ""),
}));
vi.mock("../features/cockpit/hooks/useCockpitAutoSelect", () => ({
  useCockpitAutoSelect: vi.fn(),
}));
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));
beforeEach(() => workspace.reset());

function renderTask(tasks: TaskSummary[], taskPath: string, isPlanning = false) {
  const defaults = createTestStore().getState();
  const store = createTestStore({
    harness: {
      ...defaults.harness,
      liveCockpitSessionId: 1,
      piRpcSessionIdByCockpitId: isPlanning ? { 1: "guided-create-task-20261010-180000Z" } : {},
    },
  });
  store.dispatch(workspaceLoaded(makePivanWorkspaceWithTasks(tasks)));
  store.dispatch(taskRemembered({ sessionId: 1, taskPath }));
  renderWithProviders(<TaskCockpitPane />, { store });
  return store;
}

describe("TaskCockpitPane — Kanban header projection", () => {
  it("shows exclusive post-status Planning through the real pane/header/meta and refreshed lanes", () => {
    const task = makeTaskSummary({ kanban: makeKanbanMetadata({ currentLane: "Intake" }) });
    const store = renderTask([task], task.path, true);
    const chip = screen.getByLabelText("Guided task planning session");
    expect(chip.previousElementSibling?.classList.contains("task-status-badge")).toBe(true);
    expect(chip.nextElementSibling?.classList.contains("task-progress")).toBe(true);
    expect(screen.queryByLabelText(/^Kanban lane:/)).toBeNull();
    act(() =>
      store.dispatch(
        workspaceLoaded(
          makePivanWorkspaceWithTasks([
            { ...task, kanban: makeKanbanMetadata({ currentLane: "QA" }) },
          ]),
        ),
      ),
    );
    expect(screen.getAllByLabelText("Guided task planning session")).toHaveLength(1);
    expect(screen.queryByLabelText(/^Kanban lane:/)).toBeNull();
    act(() =>
      store.dispatch(
        workspaceLoaded(makePivanWorkspaceWithTasks([{ ...task, taskCreationState: "creating" }])),
      ),
    );
    expect(screen.getByLabelText("Guided task planning session")).toBeTruthy();
    expect(screen.queryByLabelText(/^Kanban lane:/)).toBeNull();
    act(() => store.dispatch(taskRemembered({ sessionId: 1, taskPath: null })));
    expect(screen.getByText("No live task")).toBeTruthy();
    expect(screen.queryByLabelText("Guided task planning session")).toBeNull();
  });
  it.each([
    {
      label: "explicit lane over contradictory progress",
      overrides: { progressPercent: 0, kanban: makeKanbanMetadata({ currentLane: "QA" }) },
      expected: "Validation",
    },
    {
      label: "legacy task without metadata",
      overrides: { kanban: null },
      expected: "Implementation",
    },
    {
      label: "Done overriding stale metadata",
      overrides: { statusText: "✅ Done", kanban: makeKanbanMetadata({ currentLane: "Coding" }) },
      expected: "Done",
    },
  ] satisfies { label: string; overrides: Partial<TaskSummary>; expected: string }[])(
    "agrees with the board for $label",
    ({ overrides, expected }) => {
      const task = makeTaskSummary(overrides);
      const summary = makePivanWorkspaceWithTasks([task]);
      const card = deriveKanbanCards(summary.epics).find((card) => card.task.path === task.path)!;
      expect(getKanbanLaneTitle(card.laneId)).toBe(expected);
      renderTask([task], task.path);
      expect(screen.getByLabelText(`Kanban lane: ${expected}`)).toBeTruthy();
    },
  );

  it("refreshes the lane, follows exact task switches and clears unavailable cards/tasks", () => {
    const first = makeTaskSummary({ kanban: makeKanbanMetadata({ currentLane: "Coding" }) });
    const second = makeTaskSummary({
      id: "T0002",
      path: "/ws/epics/E0001-test/T0002-other",
      kanban: makeKanbanMetadata({ currentLane: "Review/PR" }),
    });
    const store = renderTask([first, second], first.path);
    expect(screen.getByLabelText("Kanban lane: Implementation")).toBeTruthy();
    act(() =>
      store.dispatch(
        workspaceLoaded(
          makePivanWorkspaceWithTasks([
            { ...first, kanban: makeKanbanMetadata({ currentLane: "QA" }) },
            second,
          ]),
        ),
      ),
    );
    expect(screen.getByLabelText("Kanban lane: Validation")).toBeTruthy();
    expect(screen.queryByLabelText("Kanban lane: Implementation")).toBeNull();
    act(() => store.dispatch(taskRemembered({ sessionId: 1, taskPath: second.path })));
    expect(screen.getByLabelText("Kanban lane: Delivery")).toBeTruthy();
    expect(screen.queryByLabelText("Kanban lane: Validation")).toBeNull();
    act(() =>
      store.dispatch(
        workspaceLoaded(
          makePivanWorkspaceWithTasks([first, { ...second, taskCreationState: "creating" }]),
        ),
      ),
    );
    expect(screen.queryByLabelText(/^Kanban lane:/)).toBeNull();
    expect(screen.getByText("T0002 — test-task")).toBeTruthy();
    act(() => store.dispatch(taskRemembered({ sessionId: 1, taskPath: null })));
    expect(screen.getByText("No live task")).toBeTruthy();
    expect(screen.queryByLabelText(/^Kanban lane:/)).toBeNull();
  });
});
