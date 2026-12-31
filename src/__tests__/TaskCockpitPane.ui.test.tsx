import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TaskCockpitHeader } from "../features/cockpit/ui/TaskCockpitShell";
import {
  toolUseEnded,
  toolUseStarted,
  turnIdle,
  turnRunning,
  userInputSent,
  type PiRpcActivityEntry,
} from "../features/session-interaction/state/piRpcSlice";
import { listTaskScreenshots, readWorkspaceFile } from "../services/workspace";
import { piRpcSessionRegistered } from "../store/slices/harnessSlice";
import { cockpitContentLoaded, taskRemembered } from "../store/slices/sessionsSlice";
import {
  loadCockpitContent,
  refreshCockpitContentForTouchedFiles,
} from "../store/thunks/harnessThunks";
import { makeKanbanMetadata, makeTaskSummary } from "./factories";
import { cockpitTabLabels } from "./factories/cockpitTabLabels";
import { cockpitRpcId, makeCockpitStore, renderTaskCockpit } from "./factories/taskCockpit";
import { renderWithProviders } from "./test-utils";

const shell = await vi.hoisted(async () =>
  (await import("./factories/piSessionShellMocks")).createPiSessionShellMock(),
);
vi.mock("../features/session-launch/hooks/usePiSessionShell", async (original) => ({
  ...(await original<typeof import("../features/session-launch/hooks/usePiSessionShell")>()),
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({
  PiSessionHarnessDock: () => <div data-testid="session-dock" />,
}));
vi.mock("../services/workspace", async (original) => ({
  ...(await original<typeof import("../services/workspace")>()),
  listTaskScreenshots: vi.fn<typeof listTaskScreenshots>(async () => []),
  readWorkspaceFile: vi.fn<typeof readWorkspaceFile>(async () => ""),
}));
afterEach(() => {
  vi.mocked(listTaskScreenshots).mockReset().mockResolvedValue([]);
  vi.mocked(readWorkspaceFile).mockReset().mockResolvedValue("");
  vi.unstubAllGlobals();
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });

it("returns focus on Escape and dismisses Create request on an outside press", () => {
  renderWithProviders(
    <TaskCockpitHeader
      task={null}
      epic={null}
      isPlanning={false}
      createRequest={{
        sessionId: 1,
        intake: {
          taskTypeLabel: "Custom template",
          idea: "Draft",
          delegated: { brief: "Make drafts easier to read." },
          activityIdentityGeneration: 1,
        },
      }}
    />,
  );
  const request = { name: "Create request" };
  const trigger = button(request.name);
  fireEvent.click(trigger);
  expect(screen.getByRole("dialog", request)).toBeVisible();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog", request)).toBeNull();
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  fireEvent.pointerDown(screen.getByText("No live task"));
  expect(screen.queryByRole("dialog", request)).toBeNull();
});

it("keeps the Session destination mounted across Debug and Indicators round trips", () => {
  renderTaskCockpit();
  expect(cockpitTabLabels()).toEqual(["Session", "Indicators", "Debug"]);
  const dock = screen.getByTestId("session-dock");
  for (const name of ["Debug", "Indicators"]) {
    fireEvent.click(button(name));
    expect(screen.getByTestId("session-dock")).toBe(dock);
    expect(dock).not.toBeVisible();
    fireEvent.click(button("Session"));
    expect(screen.getByTestId("session-dock")).toBe(dock);
    expect(dock).toBeVisible();
  }
});

it("projects assigned rail before catalog arrival, with no task title to guess", () => {
  const store = makeCockpitStore({ session: {} });
  store.dispatch(taskRemembered({ sessionId: 1, taskPath: "/ws/epics/E0005-pivan/T1631-test" }));
  renderTaskCockpit(store);
  expect(cockpitTabLabels()).toEqual([
    "Session",
    "Indicators",
    "Plan",
    "Checklist",
    "Debug",
    "Details",
    "Trace",
  ]);
  expect(screen.getByTestId("session-dock")).toBeVisible();
  for (const [name, icon] of [
    ["Session", "🤖"],
    ["Indicators", "📊"],
    ["Debug", "🔍"],
  ]) {
    expect(button(name)).toHaveTextContent(icon);
    expect(button(name)).toHaveAttribute("aria-pressed", String(name === "Session"));
  }
});

it("shows Planning in the header, not as a tab or Kanban lane", () => {
  const task = makeTaskSummary({ taskCreationState: "creating" });
  const store = makeCockpitStore({ task });
  const label = "Create task · feature · E0007";
  store.dispatch(
    piRpcSessionRegistered({
      cockpitSessionId: 1,
      rpcSessionId: "guided-create-task-20260710-150000Z",
      label,
    }),
  );
  const { container } = renderTaskCockpit(store);
  const header = within(container.querySelector<HTMLElement>(".task-cockpit-header")!);
  expect(header.getByText("Planning")).toBeVisible();
  expect(header.getByText(`${task.id} — ${task.slug}`)).toBeVisible();
  expect(header.queryByLabelText(/^Kanban lane:/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Planning" })).toBeNull();
  expect(store.getState().harness.piRpcSessionLabelByCockpitId[1]).toBe(label);
});

it("shares the task signals across tabs without repeating Cockpit progress or friction", () => {
  const task = makeTaskSummary({
    statusText: "✅ Done",
    progressPercent: 100,
    unprocessedFrictionCount: 2,
    kanbanReadWarnings: ["Fixture warning"],
    kanban: makeKanbanMetadata({ currentLane: "Done" }),
  });
  const { container } = renderTaskCockpit(makeCockpitStore({ task, session: {} }));
  const header = within(container.querySelector<HTMLElement>(".task-cockpit-header")!);
  for (const tab of ["Session", "Details"]) {
    fireEvent.click(button(tab));
    const ticket = header.getByText(`${task.id} — ${task.slug}`);
    expect(within(ticket.parentElement!).getByText("metadata warning")).toBeVisible();
    expect(header.getAllByText("100%")).toHaveLength(1);
    expect(header.queryByRole("note", { name: /unprocessed friction/ })).toBeNull();
  }
});

it.each(["edit", "write"])(
  "keeps the task header and guard independent of live %s filenames",
  (name) => {
    const task = makeTaskSummary();
    const path = `/ws/src/live-${name}.ts`;
    const store = makeCockpitStore({
      task,
      session: {
        currentModel: "openai/gpt-5.5",
        contextPct: 42,
        sessionCost: 0.21,
        isRunning: true,
        status: "running",
        activityLog: [{ type: "tool-use", id: "editing", name, input: { path }, ts: 1 }],
      },
    });
    const { container } = renderTaskCockpit(store);
    const header = container.querySelector<HTMLElement>(".task-cockpit-header")!;
    for (const tab of container.querySelectorAll<HTMLButtonElement>(".task-cockpit-tab")) {
      fireEvent.click(tab);
      expect(tab).toHaveAttribute("aria-pressed", "true");
      expect(within(header).getByText(`${task.id} — ${task.slug}`)).toBeVisible();
      expect(within(header).getByRole("button", { name: "Tool-boundary guard" })).toBeVisible();
      expect(header).not.toHaveTextContent(path);
      expect(
        header.querySelector(".task-cockpit-live-row, .agent-activity-dot, .status-details-toggle"),
      ).toBeNull();
    }
    fireEvent.click(button("Indicators"));
    const statistics = screen.getByLabelText("Session call statistics");
    expect(statistics).toHaveTextContent("Cost$0.21");
    expect(within(statistics).getByTitle("openai/gpt-5.5")).toHaveTextContent("openai gpt-5.5");
    expect(statistics).not.toHaveTextContent("42%");
  },
);

it("offers a camera-labeled Smoke tab for listed evidence and saves the existing tab ID", async () => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.mocked(listTaskScreenshots).mockResolvedValue([
    { name: "a.png", version: "1", size: 10, modifiedMs: 1 },
  ]);
  const store = makeCockpitStore({ task: makeTaskSummary() });
  renderTaskCockpit(store);
  const smoke = await screen.findByRole("button", { name: /^Smoke/ });
  expect(smoke.querySelector('[aria-hidden="true"]')).toHaveTextContent("📷");
  fireEvent.click(smoke);
  expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("smoke-screenshots");
  expect(smoke).toHaveAttribute("aria-pressed", "true");
});

it.each([
  ["Plan", "plan", "Test Plan"],
  ["Tech Spec", "tech-spec", "Test Tech Spec"],
  ["Friction", "friction", "Slow docs"],
] as const)("shows %s inline without raw-file actions", (label, panel, text) => {
  const task = makeTaskSummary();
  const store = makeCockpitStore({ task });
  store.dispatch(
    cockpitContentLoaded({
      sessionId: 1,
      checklistPath: null,
      checklistContent: "",
      tracePath: null,
      traceContent: null,
      planPath: `${task.path}/plan.md`,
      planContent: "# Test Plan",
      techSpecPath: `${task.path}/tech-spec.md`,
      techSpecContent: "# Test Tech Spec\n\n[Plan](plan.md)",
      frictionPath: `${task.path}/friction.md`,
      frictionContent: "# Friction\n\n### 2026-09-06 08:10 — Slow docs\n- Finding: slow docs",
    }),
  );
  const { container } = renderTaskCockpit(store);
  const tab = button(new RegExp(`^${label}`));
  fireEvent.click(tab);
  expect(container.querySelector(`.tab-${panel}`)).toHaveTextContent(text);
  expect(screen.getByText(`${task.id} — ${task.slug}`)).toBeVisible();
  if (panel === "friction") expect(tab).toHaveTextContent("1");
});

it("shows a new nonblank review on refresh, then hides it on removal without changing tab intent", async () => {
  const task = makeTaskSummary();
  const store = makeCockpitStore({ task });
  const path = `${task.path}/review.md`;
  let body: string | null = null;
  vi.mocked(readWorkspaceFile).mockImplementation(async (file) => {
    if (file !== path) return "";
    if (body === null) throw new Error("missing");
    return body;
  });
  await store.dispatch(loadCockpitContent({ sessionId: 1 }));
  renderTaskCockpit(store);
  const refresh = () =>
    act(async () => {
      await store.dispatch(
        refreshCockpitContentForTouchedFiles({ sessionId: 1, filePaths: [path] }),
      );
    });
  const review = { name: "Review" };
  expect(screen.queryByRole("button", review)).toBeNull();
  body = " \n\t ";
  await refresh();
  expect(screen.queryByRole("button", review)).toBeNull();

  body = "### 2026-12-25 01:23 — Review\n\n- Verdict: Keep";
  await refresh();
  const labels = cockpitTabLabels();
  expect(labels[labels.indexOf("Checklist") + 1]).toBe("Review");
  expect(button("Session")).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", review));
  expect(screen.getByRole("heading", { name: "2026-12-25 01:23 — Review" })).toBeVisible();
  expect(screen.getByText("Verdict: Keep")).toBeVisible();

  body = null;
  await refresh();
  expect(screen.queryByRole("button", review)).toBeNull();
  expect(button("Session")).toHaveAttribute("aria-pressed", "true");
  expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("review");
});

it("withholds sampled timing until its display boundaries, even after a failed tool ends", () => {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  try {
    const store = makeCockpitStore({ session: {} });
    store.dispatch(userInputSent({ sessionId: cockpitRpcId, text: "authored run" }));
    store.dispatch(turnRunning(cockpitRpcId));
    store.dispatch(toolUseStarted({ sessionId: cockpitRpcId, id: "one", name: "bash", input: {} }));
    renderTaskCockpit(store);
    fireEvent.click(button("Indicators"));
    const statistics = screen.getByLabelText("Session call statistics");
    expect(
      statistics.querySelectorAll(".cockpit-call-statistics-metrics dt, .cockpit-timing dt"),
    ).toHaveLength(5);
    expect(statistics).not.toHaveTextContent("Tool execute");
    expect(store.getState().piRpc.sessions[cockpitRpcId].sessionTiming?.phase).toBe("tool");
    act(() => vi.advanceTimersByTime(1250));
    expect(statistics).not.toHaveTextContent("Tool execute");
    act(() =>
      store.dispatch(
        toolUseEnded({
          sessionId: cockpitRpcId,
          toolUseId: "one",
          content: "failed",
          isError: true,
        }),
      ),
    );
    expect(statistics).not.toHaveTextContent("Executing");
    expect(store.getState().piRpc.sessions[cockpitRpcId].sessionTiming).toMatchObject({
      phase: "model",
      totals: { tool: 1250 },
    });
    act(() => vi.advanceTimersByTime(9999));
    expect(statistics).not.toHaveTextContent(/Tool execute|Model work/);
    act(() => vi.advanceTimersByTime(1));
    expect(statistics).toHaveTextContent("Model work10s");
    expect(store.getState().piRpc.sessions[cockpitRpcId].sessionTiming?.totals.tool).toBe(1250);
  } finally {
    cleanup();
    focus.mockRestore();
    vi.useRealTimers();
  }
});

function openDebug(activityLog: PiRpcActivityEntry[], running = false) {
  const store = makeCockpitStore({
    session: { activityLog, isRunning: running, status: running ? "running" : "idle" },
  });
  const view = renderTaskCockpit(store);
  fireEvent.click(button("Debug"));
  return view;
}

it.each(["Next AI message", "Show latest AI message"])(
  "returns from Assistant history via %s",
  (returnBy) => {
    const labels = ["First answer", "Middle answer", "Latest answer"];
    openDebug(labels.map((delta, ts) => ({ type: "text", delta, ts: ts + 1 })));
    const previous = button("Previous AI message");
    const next = button("Next AI message");
    const latest = button("Show latest AI message");
    expect(screen.getByLabelText("Assistant 3")).toBeInTheDocument();
    expect(screen.getByLabelText("Thinking 0")).toBeInTheDocument();
    expect(next).toBeDisabled();
    expect(latest).toBeDisabled();
    for (const [step, text] of [labels[1], labels[0]].entries()) {
      expect(previous).toBeEnabled();
      fireEvent.click(previous);
      expect(screen.getByText(text)).toBeVisible();
      expect(screen.queryByText(labels[2])).toBeNull();
      expect(screen.getByText(`Message ${step + 2} of 3`)).toBeVisible();
      expect(next).toBeEnabled();
      expect(latest).toBeEnabled();
    }
    expect(previous).toBeDisabled();
    if (returnBy === "Next AI message") fireEvent.click(next);
    fireEvent.click(button(returnBy));
    expect(screen.getByText(labels[2])).toBeVisible();
    expect(screen.getByText("Pinned to latest")).toBeVisible();
    expect(screen.getByText("Message 1 of 3")).toBeVisible();
    expect(latest).toBeDisabled();
  },
);

it("renders source while streaming and upgrades to Markdown only on completion", async () => {
  const { store, container } = openDebug(
    [{ type: "text", delta: "Streaming **plain** assistant", ts: 1 }],
    true,
  );
  const plain = ".task-cockpit-ai-message-plain";
  const rich = ".task-cockpit-ai-message-rich";
  expect(container.querySelector(plain)).toHaveTextContent("Streaming **plain** assistant");
  expect(container.querySelector(rich)).toBeNull();
  act(() => store.dispatch(turnIdle(cockpitRpcId)));
  await waitFor(() => expect(container.querySelector(`${rich} strong`)).toHaveTextContent("plain"));
  expect(container.querySelector(rich)).toHaveTextContent("Streaming plain assistant");
  expect(container.querySelector(plain)).toBeNull();
});

it("defaults to Assistant and remembers the Thinking filter and history after remount", () => {
  const { store, unmount } = openDebug([
    { type: "thinking", delta: "Only thinking fallback", complete: true, ts: 1 },
    { type: "thinking", delta: "Latest thinking fallback", complete: true, ts: 2 },
  ]);
  expect(
    screen.getByText("No activity captured for the currently enabled categories."),
  ).toBeVisible();
  fireEvent.click(screen.getByLabelText("Thinking 2"));
  expect(screen.getByText("Latest thinking fallback")).toBeVisible();
  unmount();
  renderTaskCockpit(store);
  expect(screen.getByLabelText("Assistant 0")).toBeChecked();
  expect(screen.getByLabelText("Thinking 2")).toBeChecked();
  expect(screen.getByText("Latest thinking fallback")).toBeVisible();
  fireEvent.click(button("Previous AI message"));
  expect(screen.getByText("Only thinking fallback")).toBeVisible();
  expect(screen.getByText("Message 2 of 2")).toBeVisible();
});

it("shows independent Assistant and Thinking counts", () => {
  openDebug([
    { type: "text", delta: "Older assistant answer", ts: 1 },
    { type: "thinking", delta: "Newer thinking trace", complete: true, ts: 3 },
    { type: "text", delta: "Latest assistant answer", ts: 2 },
  ]);
  expect(screen.getByLabelText("Assistant 2")).toBeInTheDocument();
  expect(screen.getByLabelText("Thinking 1")).toBeInTheDocument();
  expect(screen.getByText("Latest assistant answer")).toBeVisible();
  expect(screen.queryByText("Newer thinking trace")).toBeNull();
});
