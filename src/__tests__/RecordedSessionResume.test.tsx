import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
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

function card(piSessionPath: string | null, taskId = "T9001") {
  const task = makeTaskSummary({
    id: taskId,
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
    activePiSessionId: null,
    effectiveActivePiSessionId: null,
    activeTab: null,
    focusCounter: 0,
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

function ui(value: PiSessionShellContextValue, piSessionPath: string | null, mode = "kanban") {
  return (
    <PiSessionShellContext.Provider value={value}>
      <KanbanTaskDetailContent
        card={card(piSessionPath)}
        mode={mode as "kanban" | "cockpit"}
        onOpenArtifact={vi.fn()}
      />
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
    expect(resumeButton()).toHaveAccessibleDescription("Checking…");
    await waitFor(() => expect(resumeButton()).toBeEnabled());
    fireEvent.click(resumeButton());
    await waitFor(() => expect(shell.openPiSession).toHaveBeenCalledTimes(1));
    expect(shell.openPiSession).toHaveBeenCalledWith({
      showCockpit: true,
      resumeSession: expect.objectContaining({ path: PATH, label: "Recorded name" }),
    });
    expect(screen.getByText("kanban-task-workflow-1 cockpit:15")).toBeInTheDocument();
  });

  it("disables with a reason when the session file is missing, unrecorded or the lookup fails", async () => {
    existing.clear();
    const { unmount } = renderWithProviders(ui(shellValue(), PATH, mode), { store: makeStore() });
    await waitFor(() =>
      expect(resumeButton()).toHaveAccessibleDescription("Session file unavailable"),
    );
    expect(resumeButton()).toBeDisabled();
    unmount();

    renderWithProviders(ui(shellValue(), null, mode), { store: makeStore() });
    expect(resumeButton()).toBeDisabled();
    expect(resumeButton()).toHaveAccessibleDescription("Session file unavailable");
    cleanup();

    mocks.invoke.mockRejectedValue(new Error("boom"));
    const shell = shellValue();
    renderWithProviders(ui(shell, PATH, mode), { store: makeStore() });
    await waitFor(() =>
      expect(resumeButton()).toHaveAccessibleDescription("Session lookup failed"),
    );
    fireEvent.click(resumeButton());
    expect(shell.openPiSession).not.toHaveBeenCalled();
  });

  it("is disabled while the history is open even when idle or disconnected, and ignores other files", async () => {
    const store = makeStore();
    store.dispatch(sessionConnecting("rpc-open"));
    store.dispatch(sessionPathUpdated({ sessionId: "rpc-open", sessionPath: PATH }));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 3, rpcSessionId: "rpc-open" }));
    // Retained RPC facts for an unrelated file and a same-name pending tab reserve nothing here.
    store.dispatch(sessionConnecting("rpc-stale"));
    store.dispatch(sessionPathUpdated({ sessionId: "rpc-stale", sessionPath: OTHER_PATH }));
    const shell = shellValue({
      tabs: [
        {
          sessionId: "rpc-open",
          cockpitSessionId: 3,
          label: "Recorded name",
          status: "idle",
          isActive: false,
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
      isActive: true,
    };
    const store = makeStore();
    const { rerender } = renderWithProviders(ui(shellValue({ tabs: [pendingTab] }), PATH, mode), {
      store,
    });
    expect(resumeButton()).toHaveAccessibleDescription("Already open");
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
        <KanbanTaskDetailContent
          card={card(PATH)}
          mode={mode}
          onOpenArtifact={vi.fn()}
          onResumeDispatcher={onResumeDispatcher}
          localResumeSessionPath={PATH}
        />
      </PiSessionShellContext.Provider>,
      { store: makeStore() },
    );
    await waitFor(() => expect(resumeButton()).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Resume task run" }));
    expect(onResumeDispatcher).toHaveBeenCalledTimes(1);
    expect(shell.openPiSession).not.toHaveBeenCalled();
  });

  it("renders no Resume outside a session shell", () => {
    renderWithProviders(
      <KanbanTaskDetailContent card={card(PATH)} mode={mode} onOpenArtifact={vi.fn()} />,
      { store: makeStore() },
    );
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
  });
});
