import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { KanbanBoardPane } from "../features/kanban/ui/KanbanBoardPane";
import { renderWithProviders } from "./test-utils";
import { useAppSelector } from "../store/hooks";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import {
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
} from "../features/session-interaction/state/piRpcSlice";
import { selectActivePiRpcCockpitSessionIds } from "../store/selectors/harnessSelectors";
import {
  createTestStore,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: vi.fn(async () => "# Fixture"),
}));
vi.mock("../services/piRpc", () => ({
  piRpcResolveSessionPath: vi.fn(async () => "/fixture/idle.jsonl"),
}));

describe("Kanban connected-idle read model", () => {
  it("keeps card/detail Resume aligned with real no-turn connections, disconnect and RPC reuse", async () => {
    const onOpenTask = vi.fn();
    const onOpenArtifact = vi.fn();
    const onStartDispatcher = vi.fn();
    const onResumeDispatcher = vi.fn();
    const store = createTestStore();
    store.dispatch(sessionConnecting("recorded-rpc"));
    store.dispatch(sessionConnected("recorded-rpc"));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: "recorded-rpc" }));
    store.dispatch(userLiveSessionChanged(99));
    const metadata = makeKanbanMetadata();
    const task = makeTaskSummary({
      slug: "connected-idle-fixture",
      statusText: "🟡 In progress",
      kanban: {
        ...metadata,
        scheduler: {
          runState: "running",
          runId: "fixture-run",
          attempt: 1,
          controller: "gui-kanban-one-click",
          taskPath: "/ws/task",
          version: null,
          piSession: "recorded-rpc cockpit:7",
          piSessionName: null,
          piSessionPath: "/fixture/idle.jsonl",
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
      },
    });
    function ConnectedBoard() {
      const liveIds = useAppSelector(selectActivePiRpcCockpitSessionIds);
      return (
        <KanbanBoardPane
          workspace={makePivanWorkspaceWithTasks([task])}
          selectedTaskPath={null}
          onOpenTask={onOpenTask}
          onOpenArtifact={onOpenArtifact}
          onStartDispatcher={onStartDispatcher}
          onResumeDispatcher={onResumeDispatcher}
          liveCockpitSessionIds={liveIds}
        />
      );
    }
    const view = renderWithProviders(<ConnectedBoard />, { store });
    const card = screen.getByText("connected-idle-fixture").closest("article")!;
    fireEvent.click(within(card).getByText("Details"));
    const detail = screen.getByLabelText("Kanban task detail");
    await act(async () => {});
    expect(within(card).queryByText("resume available")).toBeNull();
    expect(within(card).queryByRole("button", { name: "Resume task" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Start task" })).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Resume task run" })).toBeNull();
    expect(store.getState().harness.sessionStatuses[7]).toBeUndefined();
    await act(async () => store.dispatch(sessionDisconnected("recorded-rpc")));
    await waitFor(() => expect(within(card).getByText("resume available")).toBeDefined());
    expect(within(card).getByRole("button", { name: "Resume task" })).toBeEnabled();
    expect(within(detail).getByRole("button", { name: "Resume task run" })).toBeEnabled();
    // A different connected RPC reusing the numeric slot must not hide the recorded worker.
    await act(async () => {
      store.dispatch(sessionConnecting("other-rpc"));
      store.dispatch(sessionConnected("other-rpc"));
      store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: "other-rpc" }));
    });
    expect(within(card).getByRole("button", { name: "Resume task" })).toBeEnabled();
    expect(within(detail).getByRole("button", { name: "Resume task run" })).toBeEnabled();
    view.unmount();
    renderWithProviders(<ConnectedBoard />, { store });
    await waitFor(() => expect(screen.getByRole("button", { name: "Resume task" })).toBeEnabled());
    expect(store.getState().harness.liveCockpitSessionId).toBe(99);
    expect(onResumeDispatcher).not.toHaveBeenCalled();
    expect(onStartDispatcher).not.toHaveBeenCalled();
  });
});
