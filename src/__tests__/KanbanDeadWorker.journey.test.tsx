import { expect, it, vi } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { EditorKanbanBoard } from "../app/EditorKanban";
import { PiSessionShellProvider, PiSessionsSidebarPane } from "../surfaces/PiSessionPanel";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { piRpcSessionRegistered } from "../store/slices/harnessSlice";
import {
  sessionConnecting,
  sessionConnected,
  sessionPathUpdated,
} from "../features/session-interaction/state/piRpcSlice";
import { endedSessionNotice } from "../features/session-interaction/domain/endedSessionNotice";
import { sessionStatusEvents } from "../features/session-interaction/state/panelSessionStatus";
import { usePiRpcEvents } from "../hooks/usePiRpcEvents";
import { renderWithProviders } from "./test-utils";
import {
  createTestStore,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { fakePiBridge, piEventSetters } from "./factories/piEventBridge";

vi.mock("../services/nativeTransport", () => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock("../services/piRpc", async (importOriginal) => ({
  ...(await importOriginal()),
  piRpcSendRaw: vi.fn(async () => undefined),
  piRpcResolveSessionPath: vi.fn(async () => "/fixture/worker.jsonl"),
}));
vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(async () => () => undefined),
}));
vi.mock("../features/session-interaction/ui/PiHarnessPanel", () => ({
  PiHarnessPanel: () => null,
}));

it("offers Resume once a failed worker is reported gone, with its tab still open", async () => {
  const bridge = fakePiBridge();
  const store = createTestStore();
  const metadata = makeKanbanMetadata();
  const task = makeTaskSummary({
    slug: "dead-worker",
    statusText: "🟡 In progress",
    kanban: {
      ...metadata,
      scheduler: {
        ...metadata.scheduler!,
        runState: "running",
        runId: "run",
        piSession: "worker cockpit:12",
        piSessionPath: "/fixture/worker.jsonl",
      },
    },
  });
  store.dispatch(workspaceLoaded(makePivanWorkspaceWithTasks([task])));
  store.dispatch(sessionConnecting("worker"));
  store.dispatch(sessionConnected("worker"));
  store.dispatch(sessionPathUpdated({ sessionId: "worker", sessionPath: "/fixture/worker.jsonl" }));
  store.dispatch(
    piRpcSessionRegistered({ cockpitSessionId: 12, rpcSessionId: "worker", label: "dead-worker" }),
  );
  const setters = { ...piEventSetters(), ...sessionStatusEvents(store.dispatch, "worker") };
  function WorkerEvents() {
    usePiRpcEvents("worker", 12, store.dispatch, setters);
    return null;
  }
  renderWithProviders(
    <PiSessionShellProvider>
      <WorkerEvents />
      <PiSessionsSidebarPane />
      <EditorKanbanBoard hideBoard={vi.fn()} onFilterToolbarStateChange={vi.fn()} />
    </PiSessionShellProvider>,
    { store },
  );
  await act(async () => {});
  const row = () => screen.getByRole("tab", { name: /dead-worker/ });
  const report = (status: string) =>
    act(() => bridge.emit("status", { sessionId: "worker", status }));

  act(() => bridge.emit("error", { sessionId: "worker", message: "disk full" }));
  report("error");
  expect(row()).toHaveAccessibleName(/error$/);
  expect(screen.queryByRole("button", { name: "Resume task" })).toBeNull();

  report("disconnected");
  expect(row()).toHaveAccessibleName(/ended$/);
  expect(await screen.findByRole("button", { name: "Resume task" })).toBeEnabled();
  fireEvent.click(within(screen.getByTestId("kanban-card")).getByText("Details"));
  expect(screen.getByRole("button", { name: "Resume task run" })).toBeEnabled();
  const notice = () =>
    endedSessionNotice(store.getState().workspace.summary, "/fixture/worker.jsonl");
  expect(notice()).toBe("Session ended. Use Resume task.");
  act(() => {
    store.dispatch(
      workspaceLoaded(makePivanWorkspaceWithTasks([{ ...task, statusText: "✅ Done" }])),
    );
  });
  expect(notice()).toBe("Session ended. Use Resume existing session.");
});
