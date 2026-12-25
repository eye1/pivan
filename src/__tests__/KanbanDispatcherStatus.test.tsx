import { act, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { KanbanCardView } from "../features/kanban/ui/KanbanCardView";
import { KanbanTaskDetailContent } from "../features/kanban/ui/KanbanTaskDetailContent";
import { KanbanDetailRail } from "../features/kanban/ui/KanbanDetailRail";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { PiSessionShellContext } from "../features/session-launch/hooks/usePiSessionShell";
import type { RootState } from "../store/store";
import { createPiSessionShellMock } from "./factories/piSessionShellMocks";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import { piSessionStatusClass } from "../features/session-launch/domain/shellModel";
import { selectKanbanDispatcherStatus } from "../features/kanban/state/kanbanSessionSelectors";
import {
  agentIdle,
  userLiveSessionChanged,
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
} from "../store/slices/harnessSlice";
import {
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionError,
  turnRunning,
  turnIdle,
} from "../features/session-interaction/state/piRpcSlice";
import {
  createTestStore,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { readAppCssWithImports, renderWithProviders } from "./test-utils";
import type { KanbanMetadata } from "../shared/kanban";

import { coverageVariants, decodedCoverageMetadata } from "./factories/coverageMetadata";

it.each(
  coverageVariants.flatMap((variant) => [false, true].map((warning) => ({ variant, warning }))),
)(
  "shows only read warnings as diagnostics with $variant coverage (read warning $warning)",
  ({ variant, warning }) => {
    const kanban = decodedCoverageMetadata(
      {
        currentLane: "Done",
        substate: "Complete",
        warnings: ["historical note"],
      },
      variant,
    );
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({
        statusText: "✅ Done",
        kanban,
        kanbanReadWarnings: warning ? ["Failed to read metadata"] : undefined,
      }),
    ]);
    const card = deriveKanbanCards(workspace.epics)[0];
    const view = renderWithProviders(
      <KanbanCardView card={card} selected={false} onShowDetails={vi.fn()} />,
    );
    expect(
      screen.getByLabelText("Card overlays").querySelectorAll(".kanban-badge.danger"),
    ).toHaveLength(Number(warning));
    view.unmount();
    renderWithProviders(
      <KanbanTaskDetailContent card={card} mode="kanban" onOpenArtifact={vi.fn()} />,
    );
    expect(Boolean(screen.queryByText("Failed to read metadata"))).toBe(warning);
    expect(screen.queryByLabelText("Current blockers and gates")).toBeNull();
    const notes = screen.getByLabelText("Stored notes");
    expect(notes).not.toHaveClass("warning");
    expect(notes).toHaveTextContent("historical note");
  },
);

function setStatus(
  store: ReturnType<typeof createTestStore>,
  status: string,
  sessionId = "recorded",
) {
  const actions = {
    running: turnRunning,
    idle: turnIdle,
    connecting: sessionConnecting,
    connected: sessionConnected,
    disconnected: sessionDisconnected,
  };
  if (status === "error") store.dispatch(sessionError({ sessionId, message: "Fixture error" }));
  else store.dispatch(actions[status as keyof typeof actions](sessionId));
}

function registeredStore() {
  const store = createTestStore();
  for (const [cockpitSessionId, rpcSessionId] of [
    [9, "recorded"],
    [10, "manual"],
  ] as const) {
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId, rpcSessionId }));
    store.dispatch(agentIdle({ sessionId: cockpitSessionId }));
    store.dispatch(sessionConnecting(rpcSessionId));
    store.dispatch(sessionConnected(rpcSessionId));
    setStatus(store, "running", rpcSessionId);
  }
  store.dispatch(userLiveSessionChanged(10));
  return store;
}

function dispatcherCard() {
  const scheduler: NonNullable<KanbanMetadata["scheduler"]> = {
    runState: "running",
    runId: "workflow-test",
    attempt: 1,
    piSession: "recorded cockpit:9",
    piSessionPath: "/fixture/recorded.jsonl",
    controller: null,
    taskPath: null,
    version: null,
    piSessionName: null,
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
  const task = makeTaskSummary({
    progressPercent: 70,
    lock: { owner: "fixture", started: "2026-09-07T00:00:00Z" },
    kanban: makeKanbanMetadata({ scheduler }),
  });
  return deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
}

describe("recorded dispatcher identity", () => {
  it.each(["recorded cockpit:9", "recorded", "  recorded   cockpit:9  "])(
    "resolves %s independently of selection and harness idle",
    (link) => {
      expect(selectKanbanDispatcherStatus(registeredStore().getState(), link)).toBe("running");
    },
  );

  it.each([
    null,
    "",
    "none",
    "cockpit:9",
    "missing cockpit:9",
    "recorded cockpit:10",
    "recorded cockpit:99",
    "recorded cockpit:bad",
    "recorded extra cockpit:9",
  ])("rejects absent, stale or mismatched identity %s", (link) => {
    expect(selectKanbanDispatcherStatus(registeredStore().getState(), link)).toBeNull();
  });

  it("requires both active registration and RPC status, not retained history", () => {
    const store = registeredStore();
    store.dispatch(piRpcSessionUnregistered(9));
    expect(store.getState().piRpc.sessions.recorded.status).toBe("running");
    expect(selectKanbanDispatcherStatus(store.getState(), "recorded cockpit:9")).toBeNull();
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 9, rpcSessionId: "new" }));
    expect(selectKanbanDispatcherStatus(store.getState(), "recorded cockpit:9")).toBeNull();
    expect(selectKanbanDispatcherStatus(store.getState(), "new cockpit:9")).toBeNull();
  });

  it("does not treat a bare mapping without a current connection as open", () => {
    const store = createTestStore();
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 9, rpcSessionId: "recorded" }));
    store.dispatch(sessionConnecting("recorded"));
    setStatus(store, "running");
    expect(selectKanbanDispatcherStatus(store.getState(), "recorded cockpit:9")).toBeNull();
  });
});

function renderDispatcherSurface(surface: "card" | "kanban" | "cockpit", state: RootState) {
  const card = dispatcherCard();
  const store = createTestStore({
    ...state,
    workspace: { ...state.workspace, summary: makePivanWorkspaceWithTasks([card.task]) },
  });
  const localResumeSessionPath = "/fixture/recorded.jsonl";
  if (surface === "cockpit") {
    store.dispatch(taskRemembered({ sessionId: 10, taskPath: card.task.path }));
    renderWithProviders(
      <PiSessionShellContext.Provider value={createPiSessionShellMock().value}>
        <TaskCockpitPane />
      </PiSessionShellContext.Provider>,
      { store },
    );
  } else {
    renderWithProviders(
      surface === "card" ? (
        <KanbanCardView
          card={card}
          localResumeSessionPath={localResumeSessionPath}
          selected={false}
          onShowDetails={vi.fn()}
        />
      ) : (
        <KanbanDetailRail
          card={card}
          localResumeSessionPath={localResumeSessionPath}
          dispatcherSaving={false}
          dispatcherError={null}
          onOpenTask={vi.fn()}
          onOpenArtifact={vi.fn()}
          onClose={vi.fn()}
        />
      ),
      { store },
    );
  }
  return store;
}

describe.each(["card", "kanban", "cockpit"] as const)("%s dispatcher dot", (surface) => {
  const role = surface === "card" ? "button" : "img";
  const queryDot = () => screen.queryByRole(role, { name: /Dispatcher session/ });
  it("hides a missing runtime status without falling back to the selected session", () => {
    const state = registeredStore().getState();
    renderDispatcherSurface(surface, {
      ...state,
      piRpc: { ...state.piRpc, sessions: { manual: state.piRpc.sessions.manual } },
    });
    expect(queryDot()).toBeNull();
  });

  it("keeps dispatcher-dot wording and state aligned through live updates and closure", () => {
    const store = renderDispatcherSurface(surface, registeredStore().getState());
    const wording = {
      running: "Running",
      idle: "Idle",
      connecting: "Connecting",
      connected: "Connected",
    };
    for (const status of ["running", "idle", "running", "connecting", "connected"] as const) {
      act(() => setStatus(store, status));
      const statusLabel = `Dispatcher session: ${wording[status]}`;
      const label = surface === "card" ? `Open Cockpit Session — ${statusLabel}` : statusLabel;
      const dot = screen.getByRole(role, { name: label });
      expect(dot).toHaveAttribute("title", label);
      expect(dot).toHaveClass(piSessionStatusClass(status));
      expect(dot.querySelector(".pi-session-tab-status-dot")).not.toBeNull();
      expect(dot).not.toHaveClass("kanban-badge");
      expect(dot).not.toHaveAttribute("tabindex");
      expect(screen.getAllByRole(role, { name: /Dispatcher session/ })).toHaveLength(1);
      if (surface === "card") {
        expect(dot.parentElement).toHaveClass("kanban-card-actions");
        expect(within(screen.getByLabelText("Card overlays")).queryByRole("button")).toBeNull();
      } else {
        expect(dot.closest(".kanban-detail-title-row, .task-cockpit-title-row")).toBeVisible();
        expect(screen.queryByRole("button", { name: /Dispatcher session/ })).toBeNull();
      }
    }
    const progress =
      surface === "cockpit" ? ".task-cockpit-header .tree-meta" : ".kanban-progress-badge";
    expect(document.querySelector(progress)).toHaveTextContent("70%");
    for (const status of ["disconnected", "error"]) {
      act(() => setStatus(store, status));
      expect(queryDot()).toBeNull();
    }
    act(() => {
      setStatus(store, "running");
      store.dispatch(piRpcSessionUnregistered(9));
    });
    expect(queryDot()).toBeNull();
    if (surface !== "cockpit") expect(screen.getByText("resume available")).toBeVisible();
    expect(store.getState().harness.liveCockpitSessionId).toBe(10);
  });
});

describe("board footer composition", () => {
  it.each([true, false])(
    "keeps ordered action handlers with session eligibility %s",
    (hasSession) => {
      const store = registeredStore();
      const card = dispatcherCard();
      card.task.lock = null;
      card.task.kanban!.scheduler!.runState = "idle";
      if (!hasSession) store.dispatch(piRpcSessionUnregistered(9));
      const details = vi.fn();
      const start = vi.fn();
      renderWithProviders(
        <KanbanCardView
          card={card}
          selected={false}
          onShowDetails={details}
          onStartDispatcher={start}
        />,
        { store },
      );
      const detailsButton = screen.getByRole("button", { name: "Details" });
      const startButton = screen.getByRole("button", { name: "Start task" });
      const dot = screen.queryByRole("button", { name: /Open Cockpit Session/ });
      const footer = detailsButton.closest<HTMLElement>(".kanban-card-actions")!;
      expect(within(footer).getAllByRole("button")).toEqual(
        hasSession ? [dot, detailsButton, startButton] : [detailsButton, startButton],
      );
      expect(screen.getByLabelText("Card overlays").children).toHaveLength(0);
      fireEvent.click(detailsButton);
      expect(details).toHaveBeenCalledWith(card);
      fireEvent.click(startButton);
      expect(start).toHaveBeenCalledWith(card.task);
    },
  );
});

it("retains the shared tab CSS contract for 7px busy/idle/hidden dots", () => {
  expect(piSessionStatusClass("unknown")).toBe("pi-session-tab-status-unknown");
  const css = readAppCssWithImports();
  expect(css).toMatch(/\.pi-session-tab-status-dot\s*\{[^}]*width: 7px;[^}]*height: 7px;/);
  expect(css).toMatch(
    /\.pi-session-tab-status-busy \.pi-session-tab-status-dot\s*\{\s*display: block;\s*background: #3b82f6;\s*\}/,
  );
  expect(css).toMatch(
    /@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.pi-session-tab-status-busy \.pi-session-tab-status-dot\s*\{\s*animation: status-pulse 1\.2s ease-in-out infinite;\s*animation-play-state: var\(--busy-animation-play-state, paused\);/,
  );
  expect(css).toMatch(
    /\.pi-session-tab-status-idle \.pi-session-tab-status-dot\s*\{[^}]*background: #22c55e;/,
  );
  expect(css).toMatch(
    /\.pi-session-tab-status-unknown \.pi-session-tab-status-dot\s*\{[^}]*display: none;/,
  );
});
