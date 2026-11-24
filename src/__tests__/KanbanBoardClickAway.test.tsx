import { useState } from "react";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import {
  KanbanBoardPane,
  type KanbanFilterToolbarState,
} from "../features/kanban/ui/KanbanBoardPane";
import { workspaceLoaded, summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { createTestStore, makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories/index";
import { renderWithProviders } from "./test-utils";

vi.mock("../services/git", () => ({ listAllGitChanges: vi.fn(async () => []) }));
vi.mock("../services/workspace", () => ({
  readWorkspaceFile: vi.fn(async (path: string) => `disk:${path}`),
  readWorkspaceAssetDataUrl: vi.fn(async () => "data:image/png;base64,abc"),
}));

const onOpenTask = vi.fn();
const onOpenArtifact = vi.fn();
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

function renderBoard() {
  const workspace = makePivanWorkspaceWithTasks([
    makeTaskSummary({ id: "T0140", slug: "projection-board", path: "/ws/task-a" }),
    makeTaskSummary({ id: "T0141", slug: "metadata-parser", path: "/ws/task-b" }),
  ]);
  function BoardWithToolbar() {
    const [toolbar, setToolbar] = useState<KanbanFilterToolbarState | null>(null);
    return (
      <>
        <button onClick={() => toolbar?.toggleFilters()}>Filters</button>
        <KanbanBoardPane
          workspace={workspace}
          selectedTaskPath={null}
          onOpenTask={onOpenTask}
          onOpenArtifact={onOpenArtifact}
          onFilterToolbarStateChange={setToolbar}
        />
      </>
    );
  }
  return renderWithProviders(<BoardWithToolbar />);
}

it.each([
  ["board background", ".kanban-board-workspace"],
  ["lane content", ".kanban-lane-cards"],
  ["lane heading", ".kanban-lane-header h2"],
  ["card metadata", ".kanban-card-overlays"],
])("dismisses Details on %s clicks", (_scenario, selector) => {
  renderBoard();
  fireEvent.click(screen.getByText("projection-board"));
  expect(screen.getByLabelText("Kanban task detail")).toBeDefined();
  fireEvent.click(screen.getByTestId("kanban-board-pane").querySelector(selector)!);
  expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
});

it("opens and replaces Details through nested card content and Details controls", () => {
  renderBoard();
  fireEvent.click(screen.getByText("projection-board"));
  expect(screen.getByLabelText("Kanban task detail").textContent).toContain("projection-board");
  fireEvent.click(screen.getByText("metadata-parser"));
  expect(screen.getByLabelText("Kanban task detail").textContent).toContain("metadata-parser");
  const firstCard = screen.getByText("projection-board").closest("article")!;
  fireEvent.click(within(firstCard).getByRole("button", { name: "Details" }));
  expect(screen.getByLabelText("Kanban task detail").textContent).toContain("projection-board");
  fireEvent.click(within(firstCard).getByRole("button", { name: "Details" }), { detail: 0 });
  expect(screen.getByLabelText("Kanban task detail")).toBeDefined();
});

it("dismisses Details while an outside board filter still acts on the same click", () => {
  renderBoard();
  fireEvent.click(screen.getByText("projection-board"));
  // The editor toolbar is outside the board, so opening filters retains Details.
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  expect(screen.getByLabelText("Kanban task detail")).toBeDefined();
  const filter = screen.getByLabelText("Lane: Intake");
  expect(filter).toBeChecked();
  fireEvent.click(filter);
  expect(filter).not.toBeChecked();
  expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
});

it("retains Details on internal interactions and non-click board events, with accessible Close", () => {
  renderBoard();
  fireEvent.click(screen.getByText("projection-board"));
  const detail = screen.getByLabelText("Kanban task detail");
  fireEvent.click(within(detail).getByText("Task brief"));
  const raw = within(detail).getByText("Raw transitions and warnings");
  fireEvent.click(raw);
  expect(raw.closest("details")).toHaveAttribute("open");
  fireEvent.click(within(detail).getByRole("button", { name: "Plan" }));
  expect(onOpenArtifact).toHaveBeenCalledWith(expect.objectContaining({ id: "T0140" }), "plan.md");
  fireEvent.click(within(detail).getByRole("button", { name: "Trace" }));
  expect(onOpenArtifact).toHaveBeenCalledWith(expect.objectContaining({ id: "T0140" }), "trace.md");
  const board = screen.getByTestId("kanban-board-pane");
  fireEvent.mouseMove(board);
  fireEvent.focus(board);
  fireEvent.blur(board);
  fireEvent.scroll(board);
  expect(screen.getByLabelText("Kanban task detail")).toBe(detail);
  const close = within(detail).getByRole("button", { name: "Close Kanban detail" });
  close.focus();
  expect(close).toHaveFocus();
  fireEvent.click(close, { detail: 0 });
  expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
});

it("retains navigation intent across remounts but not deliberate dismissal or workspace switching", () => {
  const workspace = makePivanWorkspaceWithTasks([makeTaskSummary({ id: "T1871" })]);
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  const props = { workspace, selectedTaskPath: null, onOpenTask, onOpenArtifact };
  const mount = () => renderWithProviders(<KanbanBoardPane {...props} />, { store });
  let view = mount();
  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  const target = store.getState().uiPrefs.kanbanDetailTarget;
  fireEvent.click(within(screen.getByLabelText("Kanban task detail")).getByText("Plan"));
  expect(store.getState().uiPrefs.kanbanDetailTarget).toEqual(target);
  view.unmount();
  view = mount();
  expect(screen.getByLabelText("Kanban task detail")).toBeDefined();
  act(() => store.dispatch(summaryRefreshed(workspace)));
  expect(screen.getByLabelText("Kanban task detail")).toBeDefined();
  fireEvent.click(screen.getByLabelText("Kanban lanes"));
  expect(store.getState().uiPrefs.kanbanDetailTarget).toBeNull();
  view.unmount();
  view = mount();
  expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  const otherWorkspace = { ...workspace, root: "/other" };
  view.rerender(<KanbanBoardPane {...props} workspace={otherWorkspace} />);
  expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
  act(() => store.dispatch(workspaceLoaded(otherWorkspace)));
  view.rerender(<KanbanBoardPane {...props} />);
  expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
});
