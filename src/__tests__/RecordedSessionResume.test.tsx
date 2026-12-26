import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { KanbanDetailRail } from "../features/kanban/ui/KanbanDetailRail";
import { KanbanTaskDetailContent } from "../features/kanban/ui/KanbanTaskDetailContent";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import {
  PiSessionShellContext,
  type PiSessionShellContextValue,
} from "../features/session-launch/hooks/usePiSessionShell";
import { piRpcSessionRegistered } from "../store/slices/harnessSlice";
import {
  sessionConnecting,
  sessionPathUpdated,
} from "../features/session-interaction/state/piRpcSlice";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import { createTestStore } from "./factories/store";
import { makeKanbanMetadata, makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories";
import { makeWorkspaceSummary, renderWithProviders } from "./test-utils";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

const PATH = "/sessions/recorded.jsonl";
const OTHER_PATH = "/sessions/other.jsonl";

function scheduler(piSessionPath: string | null, piSessionName: string | null = "Recorded name") {
  return {
    runState: "running" as const,
    runId: "workflow-1",
    attempt: 1,
    piSession: "kanban-task-workflow-1 cockpit:15",
    piSessionPath,
    piSessionName,
    controller: null,
    taskPath: null,
    version: null,
    continuationOf: null,
    executionModel: null,
    sessionCostUsd: null,
    started: null,
    lastHeartbeat: null,
    pauseRequested: null,
    stopRequested: null,
    stopReason: null,
    lastOutcome: null,
  };
}

function card(piSessionPath: string | null, finished = false) {
  const task = makeTaskSummary({
    ...(finished ? { statusText: "✅ Done", reviewVerdict: "keep" } : {}),
    kanban: makeKanbanMetadata({ scheduler: scheduler(piSessionPath) }),
  });
  return deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
}

function makeStore() {
  return createTestStore({
    workspace: {
      ...workspaceSlice.getInitialState(),
      summary: makeWorkspaceSummary({ root: "/fixture", epics: [] }),
    },
  });
}

function shellValue(
  overrides: Partial<PiSessionShellContextValue> = {},
): PiSessionShellContextValue {
  return {
    tabs: [],
    canOpenPiSession: true,
    openPiSession: vi.fn(() => "pi-session-new"),
    selectPiSession: vi.fn(),
    setSessionListInteraction: vi.fn(),
    renamePiSession: vi.fn(),
    closePiSession: vi.fn(async () => {}),
    registerHarnessHost: vi.fn(),
    ...overrides,
  };
}

function detail(
  mode: "kanban" | "cockpit",
  props: Pick<
    React.ComponentProps<typeof KanbanTaskDetailContent>,
    "card" | "onResumeDispatcher" | "localResumeSessionPath"
  >,
) {
  return mode === "kanban" ? (
    <KanbanDetailRail
      {...props}
      onOpenArtifact={vi.fn()}
      onOpenTask={vi.fn()}
      onClose={vi.fn()}
      dispatcherSaving={false}
      dispatcherError={null}
    />
  ) : (
    <KanbanTaskDetailContent {...props} mode="cockpit" onOpenArtifact={vi.fn()} />
  );
}

function ui(
  value: PiSessionShellContextValue,
  piSessionPath: string | null,
  mode: "kanban" | "cockpit",
  finished = false,
) {
  return (
    <PiSessionShellContext.Provider value={value}>
      {detail(mode, { card: card(piSessionPath, finished) })}
    </PiSessionShellContext.Provider>
  );
}

const resumeButton = () => screen.getByRole("button", { name: "Resume" });
let existing: Set<string>;

beforeEach(() => {
  existing = new Set([PATH, OTHER_PATH]);
  mocks.invoke.mockReset().mockImplementation(async (command, args) => {
    if (command === "pi_rpc_resolve_session_path") {
      const path = args?.sessionPath as string;
      return existing.has(path) ? path : null;
    }
    return null;
  });
});
afterEach(cleanup);

describe.each(["kanban", "cockpit"] as const)("%s Details recorded-session Resume", (mode) => {
  it("resumes the exact recorded file through the ordinary selected-history launch", async () => {
    const shell = shellValue();
    renderWithProviders(ui(shell, PATH, mode), { store: makeStore() });
    expect(resumeButton()).toBeDisabled();
    await waitFor(() => expect(resumeButton()).toBeEnabled());
    fireEvent.click(resumeButton());
    await waitFor(() => expect(shell.openPiSession).toHaveBeenCalledTimes(1));
    expect(shell.openPiSession).toHaveBeenCalledWith({
      showCockpit: true,
      canLand: expect.any(Function),
      resumeSession: expect.objectContaining({ path: PATH, label: "Recorded name" }),
    });
    expect(screen.getByText("kanban-task-workflow-1 cockpit:15")).toBeInTheDocument();
  });

  it.each([
    { state: "missing", path: PATH, reason: "Session file unavailable" },
    { state: "lookup failure", path: PATH, reason: "Session lookup failed" },
  ])("uses actionable disabled Resume wording for $state", async ({ state, path, reason }) => {
    if (state === "missing") existing.clear();
    if (state === "lookup failure") mocks.invoke.mockRejectedValue(new Error("boom"));
    const shell = shellValue();
    renderWithProviders(ui(shell, path, mode), { store: makeStore() });
    await waitFor(() => expect(resumeButton()).toHaveAccessibleDescription(reason));
    expect(resumeButton()).toBeDisabled();
    fireEvent.click(resumeButton());
    expect(shell.openPiSession).not.toHaveBeenCalled();
  });

  it("is disabled while the history is open even when idle or disconnected, and ignores other files", async () => {
    const store = makeStore();
    store.dispatch(sessionConnecting("rpc-open"));
    store.dispatch(sessionPathUpdated({ sessionId: "rpc-open", sessionPath: PATH }));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 3, rpcSessionId: "rpc-open" }));
    store.dispatch(sessionConnecting("rpc-stale"));
    store.dispatch(sessionPathUpdated({ sessionId: "rpc-stale", sessionPath: OTHER_PATH }));
    const shell = shellValue({
      tabs: [
        {
          sessionId: "rpc-open",
          cockpitSessionId: 3,
          label: "Recorded name",
          status: "idle",
        },
      ],
    });
    renderWithProviders(ui(shell, PATH, mode), { store });
    expect(resumeButton()).toBeDisabled();
    expect(resumeButton()).toHaveAccessibleDescription("Already open");
    fireEvent.click(resumeButton());
    expect(shell.openPiSession).not.toHaveBeenCalled();
    cleanup();

    renderWithProviders(ui(shellValue(), OTHER_PATH, mode), { store });
    await waitFor(() => expect(resumeButton()).toBeEnabled());
  });

  it("treats a pending selected-file launch as open and restores eligibility when its tab closes", async () => {
    const pendingTab = {
      sessionId: "pending",
      cockpitSessionId: null,
      label: "Anything",
      resumeSessionPath: PATH,
      status: "connecting",
    };
    const store = makeStore();
    const { rerender } = renderWithProviders(ui(shellValue({ tabs: [pendingTab] }), PATH, mode), {
      store,
    });
    expect(resumeButton()).toBeDisabled();
    rerender(ui(shellValue({ tabs: [] }), PATH, mode));
    await waitFor(() => expect(resumeButton()).toBeEnabled());
  });

  it("rechecks file and open membership at the click boundary and reports honest errors", async () => {
    const shell = shellValue();
    renderWithProviders(ui(shell, PATH, mode), { store: makeStore() });
    await waitFor(() => expect(resumeButton()).toBeEnabled());
    existing.delete(PATH);
    fireEvent.click(resumeButton());
    expect(
      await screen.findByText("The recorded session file is no longer available."),
    ).toHaveAttribute("role", "alert");
    expect(shell.openPiSession).not.toHaveBeenCalled();
    expect(resumeButton()).toBeEnabled();
  });

  it("rejects a history that opens during exact-path resolution", async () => {
    const store = makeStore();
    const shell = shellValue();
    renderWithProviders(ui(shell, PATH, mode), { store });
    await waitFor(() => expect(resumeButton()).toBeEnabled());
    const fallback = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation(async (command, args) => {
      const result = await fallback(command, args);
      act(() => {
        store.dispatch(sessionConnecting("late"));
        store.dispatch(sessionPathUpdated({ sessionId: "late", sessionPath: PATH }));
        store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 8, rpcSessionId: "late" }));
      });
      return result;
    });
    fireEvent.click(resumeButton());
    await waitFor(() => expect(shell.openPiSession).not.toHaveBeenCalled());
    await screen.findByText("This session is already open.");
  });

  it("launches once for rapid duplicate clicks", async () => {
    const shell = shellValue();
    renderWithProviders(ui(shell, PATH, mode), { store: makeStore() });
    await waitFor(() => expect(resumeButton()).toBeEnabled());
    fireEvent.click(resumeButton());
    fireEvent.click(resumeButton());
    await waitFor(() => expect(shell.openPiSession).toHaveBeenCalledTimes(1));
  });

  it("drops stale results when the recorded file changes before resolution finishes", async () => {
    let release: (path: string) => void = () => {};
    mocks.invoke.mockImplementation(
      (command, args) =>
        new Promise((resolve) => {
          if (command !== "pi_rpc_resolve_session_path") return resolve(null);
          if (args?.sessionPath === PATH) release = resolve;
          else resolve(args?.sessionPath);
        }),
    );
    const shell = shellValue();
    const { rerender } = renderWithProviders(ui(shell, PATH, mode), { store: makeStore() });
    rerender(ui(shell, OTHER_PATH, mode));
    await waitFor(() => expect(resumeButton()).toBeEnabled());
    act(() => release(PATH));
    expect(resumeButton()).toBeEnabled();
    fireEvent.click(resumeButton());
    await waitFor(() =>
      expect(shell.openPiSession).toHaveBeenCalledWith(
        expect.objectContaining({ resumeSession: expect.objectContaining({ path: OTHER_PATH }) }),
      ),
    );
  });

  it("keeps task-run Resume separate and unchanged", async () => {
    const onResumeDispatcher = vi.fn();
    const shell = shellValue();
    renderWithProviders(
      <PiSessionShellContext.Provider value={shell}>
        {detail(mode, { card: card(PATH), onResumeDispatcher, localResumeSessionPath: PATH })}
      </PiSessionShellContext.Provider>,
      { store: makeStore() },
    );
    await waitFor(() => expect(resumeButton()).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Resume task run" }));
    expect(onResumeDispatcher).toHaveBeenCalledTimes(1);
    expect(shell.openPiSession).not.toHaveBeenCalled();
  });

  it("renders no Resume outside a session shell", () => {
    renderWithProviders(detail(mode, { card: card(PATH) }), { store: makeStore() });
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
  });
});

it.each([false, true])(
  "places the only Kanban session Resume directly before Close (finished: %s)",
  async (finished) => {
    existing.clear();
    const shell = shellValue();
    const { rerender } = renderWithProviders(ui(shell, PATH, "kanban", finished), {
      store: makeStore(),
    });
    const close = screen.getByRole("button", { name: "Close Kanban detail" });
    expect(resumeButton().closest("header")).toBe(close.closest("header"));
    expect(
      resumeButton().compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      await within(close.closest("header")!).findByText("Session file unavailable"),
    ).toBeVisible();
    rerender(ui(shell, null, "kanban", finished));
    expect(screen.getByRole("button", { name: "Close Kanban detail" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
  },
);

it("places the only finished Cockpit session Resume with the review action", () => {
  renderWithProviders(ui(shellValue(), PATH, "cockpit", true), { store: makeStore() });
  const indicators = within(screen.getByRole("region", { name: "Indicators" }));
  expect(indicators.getByRole("button", { name: "Review: Keep" })).toBeVisible();
  expect(indicators.getByRole("button", { name: "Resume" })).toBe(resumeButton());
});
