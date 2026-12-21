import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePiSessionShell } from "../features/session-launch/hooks/usePiSessionShell";
import {
  sessionConnected,
  sessionConnecting,
  sessionPathUpdated,
  turnRunning,
} from "../features/session-interaction/state/piRpcSlice";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import {
  listenForSessionRelationsChange,
  readSessionRelations,
} from "../services/sessionRelations";
import { piRpcSessionRegistered } from "../store/slices/harnessSlice";
import { PiSessionShellProvider, PiSessionsSidebarPane } from "../surfaces/PiSessionPanel";
import {
  makeEpicSummary,
  makeTaskSummary,
  renderWithProviders,
  createTestStore,
} from "./test-utils";

vi.mock("../features/session-interaction/ui/PiHarnessPanel", () => ({
  PiHarnessPanel: () => null,
}));
vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(async () => () => undefined),
  reportDevBridgeResult: vi.fn(async () => undefined),
}));
vi.mock("../services/sessionRelations");

afterEach(() => vi.resetAllMocks());

const task = "epics/E0001-demo/T0001-worker";
const root = "/session-tree-fixture";
const links = { creators: [], tasks: [{ task, createdBy: "/coordinator.jsonl", watchers: [] }] };
const list = () => within(screen.getByRole("tablist", { name: "AI sessions" }));
const coordinator = () => list().getByRole("tab", { name: /Coordinator/ });
const child = () => list().getByRole("tab", { name: /Worker/ });
const group = () => list().getByRole("group", { name: "Sessions under Coordinator" });

function mountTree() {
  const read = vi.mocked(readSessionRelations);
  read.mockResolvedValue(links);
  let notify: () => void = () => {
    throw new Error("Relation listener not ready");
  };
  vi.mocked(listenForSessionRelationsChange).mockImplementation(async (refresh) => {
    notify = refresh;
    return () => undefined;
  });
  const store = createTestStore();
  const taskPath = `${root}/${task}`;
  store.dispatch(
    summaryRefreshed({
      root,
      repos: [],
      currentUser: { name: "test", error: null },
      epics: [
        makeEpicSummary({ id: "E0001", tasks: [makeTaskSummary({ id: "T0001", path: taskPath })] }),
      ],
    }),
  );
  store.dispatch(
    piRpcSessionRegistered({
      cockpitSessionId: 1,
      rpcSessionId: "coordinator",
      label: "Coordinator",
    }),
  );
  store.dispatch(
    piRpcSessionRegistered({
      cockpitSessionId: 2,
      rpcSessionId: "kanban-task-worker",
      label: "Worker",
      context: { taskPath, epicId: "E0001", taskId: "T0001", taskSlug: "worker", runId: null },
    }),
  );
  for (const id of ["coordinator", "kanban-task-worker"]) {
    store.dispatch(sessionConnecting(id));
    store.dispatch(sessionConnected(id));
  }
  store.dispatch(
    sessionPathUpdated({ sessionId: "coordinator", sessionPath: "/coordinator.jsonl" }),
  );
  store.dispatch(turnRunning("kanban-task-worker"));
  function SelectFromElsewhere() {
    const shell = usePiSessionShell();
    return (
      <button onClick={() => shell.selectPiSession("kanban-task-worker")}>
        Select worker elsewhere
      </button>
    );
  }
  const view = (show: boolean) => (
    <PiSessionShellProvider>
      <SelectFromElsewhere />
      {show && <PiSessionsSidebarPane />}
    </PiSessionShellProvider>
  );
  const rendered = renderWithProviders(view(true), { store });
  return { read, notify: () => notify(), show: (show: boolean) => rendered.rerender(view(show)) };
}

it("discloses a labelled group with the existing tabs, keyboard arrows and focus recovery", async () => {
  mountTree();
  const chevron = await list().findByRole("button", { name: "Collapse 1 session" });
  expect(chevron).toBeInstanceOf(HTMLButtonElement);
  expect(chevron).toHaveAttribute("aria-controls", group().id);
  expect(chevron).toHaveAttribute("aria-expanded", "true");
  expect(group()).toContainElement(child());
  expect(child()).toHaveAttribute(
    "aria-description",
    expect.stringContaining("Child of Coordinator"),
  );

  child().focus();
  fireEvent.click(chevron);
  expect(coordinator()).toHaveFocus();
  expect(chevron).toHaveTextContent("1");
  expect(chevron).toHaveAttribute("title", "1 session · 1 running");
  expect(chevron).toHaveAttribute("aria-expanded", "false");
  expect(list().queryByRole("tab", { name: /Worker/ })).toBeNull();
  fireEvent.keyDown(coordinator(), { key: "ArrowRight" });
  expect(group()).toContainElement(child());
  fireEvent.keyDown(coordinator(), { key: "ArrowLeft" });
  expect(chevron).toHaveAttribute("aria-expanded", "false");
});

it("reveals an externally selected child once and keeps a manual collapse across Sidebar remounts", async () => {
  const f = mountTree();
  fireEvent.click(await list().findByRole("button", { name: "Collapse 1 session" }));
  fireEvent.click(screen.getByRole("button", { name: "Select worker elsewhere" }));
  expect(await list().findByRole("tab", { name: /Worker/, selected: true })).toBeVisible();
  fireEvent.click(list().getByRole("button", { name: "Collapse 1 session" }));
  f.show(false);
  f.show(true);
  await list().findByRole("button", { name: "Expand 1 session" });
  expect(list().queryByRole("tab", { name: /Worker/ })).toBeNull();
  fireEvent.click(coordinator());
  fireEvent.click(screen.getByRole("button", { name: "Select worker elsewhere" }));
  expect(await list().findByRole("tab", { name: /Worker/, selected: true })).toBeVisible();
});

it("coalesces hints and holds changed links while pointing, then flattens on the latest read failure", async () => {
  const f = mountTree();
  await list().findByRole("group");
  f.read.mockRejectedValue(new Error("unavailable"));
  fireEvent.pointerEnter(screen.getByRole("tablist", { name: "AI sessions" }));
  await act(async () => {
    f.notify();
    f.notify();
    await waitFor(() => expect(f.read).toHaveBeenCalledTimes(2));
  });
  expect(group()).toContainElement(child());
  fireEvent.pointerLeave(screen.getByRole("tablist", { name: "AI sessions" }));
  await waitFor(() => expect(list().queryByRole("group")).toBeNull());
  expect(child()).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});
