import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EditorKanbanBoard } from "../app/EditorKanban";
import { useEditorKanban } from "../app/hooks/useEditorKanban";
import { KanbanBoardPane } from "../features/kanban/ui/KanbanBoardPane";
import { openFile, userOpenCockpit } from "../features/editor/commands";
import { selectActiveTab } from "../features/editor/state/tabsSelectors";
import { userTaskOpened } from "../features/workspace/state/selectionSlice";
import { summaryRefreshed, workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { renderWithProviders } from "./test-utils";
import { createTestStore, makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories";

// Only file IO is substituted: real board, hook, callbacks, commands and reducers run.
vi.mock("../services/workspace", () => ({
  readWorkspaceFile: vi.fn(async (path: string) => `disk:${path}`),
}));

const taskA = makeTaskSummary({
  id: "T1416",
  slug: "detail-a",
  path: "/ws/task-a",
  goalText: "Original task brief describing the behavior before the summary refresh.",
});
const taskB = makeTaskSummary({ id: "T1417", slug: "detail-b", path: "/ws/task-b" });
const workspace = makePivanWorkspaceWithTasks([taskA, taskB]);
const noop = () => {};

function details(slug: string) {
  fireEvent.click(
    within(screen.getByText(slug).closest("article")!).getByRole("button", { name: "Details" }),
  );
}

function NavigationComposition() {
  const board = useEditorKanban();
  const dispatch = useAppDispatch();
  const activeTab = useAppSelector(selectActiveTab);
  return (
    <>
      <button onClick={board.open}>Return to Kanban</button>
      <button onClick={() => void dispatch(userOpenCockpit())}>Visit Cockpit</button>
      <button onClick={() => void dispatch(openFile({ path: "/ws/README.md", source: "project" }))}>
        Visit editor
      </button>
      {board.visible ? (
        <EditorKanbanBoard
          hideBoard={board.hide}
          onFilterToolbarStateChange={board.onFilterToolbarStateChange}
        />
      ) : (
        <div data-testid="away-surface">{activeTab?.kind}</div>
      )}
    </>
  );
}

beforeEach(() => localStorage.clear());

describe("retained Kanban Details navigation", () => {
  it.each(["Plan", "Trace", "Cockpit", "editor"])(
    "restores the real rail after the connected %s round trip",
    async (destination) => {
      const store = createTestStore();
      store.dispatch(workspaceLoaded(workspace));
      renderWithProviders(<NavigationComposition />, { store });
      details("detail-a");
      const originalRail = screen.getByLabelText("Kanban task detail");
      if (destination === "Plan" || destination === "Trace") {
        fireEvent.click(within(originalRail).getByRole("button", { name: destination }));
        await waitFor(() =>
          expect(selectActiveTab(store.getState())).toMatchObject({
            kind: "task-artifact",
            path: `${taskA.path}/${destination.toLowerCase()}.md`,
            content: `disk:${taskA.path}/${destination.toLowerCase()}.md`,
          }),
        );
      } else {
        fireEvent.click(screen.getByRole("button", { name: `Visit ${destination}` }));
        await waitFor(() =>
          expect(selectActiveTab(store.getState())?.kind).toBe(
            destination === "Cockpit" ? "live-cockpit" : "project-file",
          ),
        );
      }
      expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
      expect(originalRail.isConnected).toBe(false);
      fireEvent.click(screen.getByRole("button", { name: "Return to Kanban" }));
      expect(screen.getByLabelText("Kanban task detail")).not.toBe(originalRail);
      expect(screen.getByLabelText("Kanban task detail")).toHaveTextContent("detail-a");

      // An unrelated selected task and refreshed facts must not retarget the rail.
      act(() => {
        store.dispatch(userTaskOpened({ epicId: workspace.epics[0].id, taskPath: taskB.path }));
        store.dispatch(summaryRefreshed(workspace));
      });
      expect(screen.getByLabelText("Kanban task detail")).toHaveTextContent("detail-a");
      details("detail-b");
      fireEvent.click(screen.getByRole("button", { name: "Visit Cockpit" }));
      fireEvent.click(screen.getByRole("button", { name: "Return to Kanban" }));
      expect(screen.getByLabelText("Kanban task detail")).toHaveTextContent("detail-b");
      expect(screen.getByLabelText("Kanban task detail")).not.toHaveTextContent("detail-a");
      fireEvent.click(screen.getByRole("button", { name: "Close Kanban detail" }));
      fireEvent.click(screen.getByRole("button", { name: "Visit Cockpit" }));
      fireEvent.click(screen.getByRole("button", { name: "Return to Kanban" }));
      expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    },
  );

  it("derives fresh filtered cards through loading, disappearance and foreign roots, never stale snapshots", () => {
    localStorage.setItem("pivan.kanban-filters", JSON.stringify({ filtersCollapsed: false }));
    const store = createTestStore();
    const board = (summary: typeof workspace | null) => (
      <KanbanBoardPane
        workspace={summary}
        selectedTaskPath={taskB.path}
        onOpenTask={noop}
        onOpenArtifact={noop}
      />
    );
    const view = renderWithProviders(board(workspace), { store });
    details("detail-a");
    view.rerender(board(null));
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    const refreshed = makePivanWorkspaceWithTasks([
      {
        ...taskA,
        goalText: "Fresh task brief describing the updated behavior after the summary refresh.",
      },
      taskB,
    ]);
    view.rerender(board(refreshed));
    expect(screen.getByLabelText("Kanban task detail")).toHaveTextContent(
      "Fresh task brief describing the updated behavior",
    );
    expect(screen.getByLabelText("Kanban task detail")).not.toHaveTextContent(
      "Original task brief describing the behavior",
    );
    fireEvent.click(screen.getByLabelText("Lane: Implementation"));
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    expect(store.getState().uiPrefs.kanbanDetailTarget).toBeNull();
    fireEvent.click(screen.getByLabelText("Lane: Implementation"));
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    // A board filter click deliberately dismisses Details. Reopen it to continue
    // testing disappearance and workspace qualification independently of dismissal.
    details("detail-a");
    expect(screen.getByLabelText("Kanban task detail")).toHaveTextContent("detail-a");
    view.rerender(board(makePivanWorkspaceWithTasks([taskB])));
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    // Deliberately collide task paths so only the workspace qualifier prevents leakage.
    view.rerender(board({ ...workspace, root: "/foreign" }));
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    act(() => store.dispatch(workspaceLoaded({ ...workspace, root: "/foreign" })));
    view.rerender(board(workspace));
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    view.unmount();
    renderWithProviders(board(workspace), { store: createTestStore() });
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
  });
});
