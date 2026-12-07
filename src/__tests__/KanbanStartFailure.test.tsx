import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EditorKanbanBoard, EditorKanbanStartFailure } from "../app/EditorKanban";
import { useEditorKanban } from "../app/hooks/useEditorKanban";
import { GlobalErrorBanners } from "../components/GlobalErrorBanners";
import { startKanbanSchedulerDispatcher } from "../features/kanban/state/kanbanThunks";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { kanbanStartClaim } from "../services/taskReady";
import { scanCurrentWorkspace } from "../services/workspace";
import { piRpcResolveSessionPath } from "../services/piRpc";
import type { TaskSummary } from "../types";
import {
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { createTestStore, renderWithProviders } from "./test-utils";

vi.mock("../services/taskReady", async (load) => ({
  ...(await load<typeof import("../services/taskReady")>()),
  kanbanStartClaim: vi.fn(),
}));
vi.mock("../services/workspace", async (load) => ({
  ...(await load<typeof import("../services/workspace")>()),
  scanCurrentWorkspace: vi.fn(),
}));
vi.mock("../services/piRpc", async (load) => ({
  ...(await load<typeof import("../services/piRpc")>()),
  piRpcGetAvailableModelsSnapshot: vi.fn(async () => ({ models: [] })),
  piRpcResolveSessionPath: vi.fn(async () => null),
}));

const task = makeTaskSummary({
  id: "T1998",
  slug: "smoke-start",
  statusText: "🟡 Not started",
  kanban: makeKanbanMetadata({
    modeType: "Dispatcher-managed",
    currentLane: "Intake",
    scheduler: null,
  }),
});
const workspace = makePivanWorkspaceWithTasks([task]);
const failure = "The start was not accepted; review the saved session before restarting.";
const startForm = { name: "Kanban start task confirmation" };
const failureDialog = { name: "Could not start T1998" };
const retryButton = { name: "Open Start again" };

function Shell() {
  const kanban = useEditorKanban(true);
  return (
    <>
      <button onClick={kanban.hide}>Show Cockpit</button>
      {kanban.visible ? (
        <EditorKanbanBoard
          hideBoard={kanban.hide}
          onFilterToolbarStateChange={kanban.onFilterToolbarStateChange}
        />
      ) : (
        <p>Cockpit screen</p>
      )}
      <GlobalErrorBanners />
      <EditorKanbanStartFailure openBoard={kanban.open} />
    </>
  );
}

function setup() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  renderWithProviders(<Shell />, { store });
  return store;
}

function submitStart() {
  fireEvent.click(screen.getByRole("button", { name: "Start task" }));
  fireEvent.submit(screen.getByRole("form", startForm));
  expect(screen.queryByRole("form", startForm)).not.toBeInTheDocument();
}

beforeEach(() => {
  localStorage.clear();
  vi.resetAllMocks();
  vi.mocked(scanCurrentWorkspace).mockResolvedValue(workspace);
  vi.mocked(piRpcResolveSessionPath).mockResolvedValue(null);
});

describe("background Start failure", () => {
  it.each(["Kanban", "Cockpit"])(
    "shows the preserved error without a banner on %s and can reopen Start",
    async (surface) => {
      let reject!: (reason: Error) => void;
      vi.mocked(kanbanStartClaim).mockImplementationOnce(
        () =>
          new Promise((_done, fail) => {
            reject = fail;
          }),
      );
      setup();
      submitStart();
      expect(screen.queryByRole("dialog", failureDialog)).not.toBeInTheDocument();
      if (surface === "Cockpit") {
        fireEvent.click(screen.getByRole("button", { name: "Show Cockpit" }));
        expect(screen.queryByText(task.slug)).not.toBeInTheDocument();
        expect(screen.getByText("Cockpit screen")).toBeInTheDocument();
      }
      await act(async () => reject(new Error(failure)));
      const modal = screen.getByRole("dialog", failureDialog);
      expect(modal).toHaveTextContent(failure);
      expect(within(modal).getByRole("button", { name: "Close" })).toHaveFocus();
      expect(
        screen.queryByRole("button", { name: "Dismiss workspace error" }),
      ).not.toBeInTheDocument();
      fireEvent.click(await within(modal).findByRole("button", retryButton));
      expect(screen.getByRole("form", startForm)).toHaveTextContent("Start T1998");
      expect(screen.queryByRole("dialog", failureDialog)).not.toBeInTheDocument();
      expect(kanbanStartClaim).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["missing", "ineligible", "resumable", "other workspace"])(
    "offers only Close when the fresh task is %s",
    async (scenario) => {
      vi.mocked(kanbanStartClaim).mockRejectedValueOnce(new Error(failure));
      const stopped: TaskSummary = { ...task, statusText: "❌ Cancelled" };
      const resumable: TaskSummary = {
        ...task,
        kanban: makeKanbanMetadata({
          scheduler: {
            runState: "failed",
            runId: "previous",
            attempt: 1,
            controller: "gui-kanban-one-click",
            taskPath: task.path,
            version: null,
            piSession: "rpc-previous cockpit:12",
            piSessionName: null,
            piSessionPath: "/saved/session.jsonl",
            continuationOf: null,
            executionModel: null,
            sessionCostUsd: null,
            started: null,
            lastHeartbeat: null,
            pauseRequested: null,
            stopRequested: null,
            stopReason: null,
            lastOutcome: null,
          },
        }),
      };
      vi.mocked(piRpcResolveSessionPath).mockResolvedValue("/saved/session.jsonl");
      const fresh =
        scenario === "missing"
          ? makePivanWorkspaceWithTasks([])
          : scenario === "ineligible"
            ? makePivanWorkspaceWithTasks([stopped])
            : scenario === "resumable"
              ? makePivanWorkspaceWithTasks([resumable])
              : { ...workspace, root: "/other" };
      vi.mocked(scanCurrentWorkspace).mockResolvedValue(fresh);
      setup();
      submitStart();
      const modal = await screen.findByRole("dialog", failureDialog);
      await waitFor(() => expect(scanCurrentWorkspace).toHaveBeenCalled());
      if (scenario === "resumable")
        await waitFor(() =>
          expect(piRpcResolveSessionPath).toHaveBeenCalledWith("/saved/session.jsonl"),
        );
      expect(within(modal).queryByRole("button", retryButton)).not.toBeInTheDocument();
      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.queryByRole("dialog", failureDialog)).not.toBeInTheDocument();
      expect(screen.queryByRole("form", startForm)).not.toBeInTheDocument();
    },
  );

  it("withdraws the retry option after switching workspaces", async () => {
    vi.mocked(kanbanStartClaim).mockRejectedValueOnce(new Error(failure));
    const store = setup();
    submitStart();
    await screen.findByRole("button", retryButton);
    act(() => {
      store.dispatch(workspaceLoaded({ ...workspace, root: "/other" }));
    });
    const modal = screen.getByRole("dialog", failureDialog);
    expect(within(modal).queryByRole("button", retryButton)).not.toBeInTheDocument();
    fireEvent.click(within(modal).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("form", startForm)).not.toBeInTheDocument();
  });

  it("keeps non-dialog start failures in the workspace banner", async () => {
    vi.mocked(kanbanStartClaim).mockRejectedValueOnce(new Error(failure));
    const store = setup();
    await act(async () => {
      await store.dispatch(startKanbanSchedulerDispatcher({ task }));
    });
    expect(screen.getByRole("button", { name: "Dismiss workspace error" })).toBeInTheDocument();
    expect(screen.getByText(failure, { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", failureDialog)).not.toBeInTheDocument();
  });
});
