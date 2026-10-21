import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";
import {
  useEditorPiSessionLaunchActions,
  type EditorPiSessionLaunchActionsInput,
} from "../features/session-launch/hooks/useEditorPiSessionLaunchActions";
import { buildProposedTaskReviewPrompt } from "../features/session-launch/prompts/proposedTaskReviewPrompt";
import { canReviewTaskProposal, isProposedTask } from "../shared/taskCreation";
import { scanCurrentWorkspace } from "../services/workspace";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { EditorKanbanBoard } from "../app/EditorKanban";
import {
  createTestStore,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";

vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: vi.fn(),
  readWorkspaceFile: vi.fn(async () => ""),
}));

const reviewTab = {
  sessionId: "review-1",
  cockpitSessionId: 4,
  label: "Review proposal · T0001",
  status: "idle",
  isActive: false,
};

const task = makeTaskSummary({
  id: "T0001",
  slug: "proposal",
  path: "/ws/epics/E0001-test/T0001-proposal",
  statusText: "🔵 Proposed",
  taskCreationState: "creating",
  kanban: null,
});
const workspace = makePivanWorkspaceWithTasks([task], { root: "/ws" });

function setup() {
  vi.mocked(scanCurrentWorkspace).mockResolvedValue(workspace);
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  const openPiSession = vi.fn((): string | null => "review-1");
  const selectPiSession = vi.fn();
  const hideKanbanBoard = vi.fn();
  const props: EditorPiSessionLaunchActionsInput = {
    workspaceRoot: "/ws",
    allReposGitStatus: null,
    harnessDivergenceIndicator: { visible: false },
    workspaceCiMonitorRecord: null,
    ciMonitorInFlight: false,
    ciMonitorLastSweepAt: null,
    ciMonitorLastError: null,
    openPiSession,
    selectPiSession,
    hideKanbanBoard,
    tabs: [],
  };
  const hook = renderHook((input) => useEditorPiSessionLaunchActions(input), {
    initialProps: props,
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  });
  return { ...hook, props, store, openPiSession, selectPiSession, hideKanbanBoard };
}

describe("proposal review boundary", () => {
  it("recognizes only Proposed status, not arbitrary labels; refuses warning/newer records", () => {
    for (const statusText of ["🔵 Proposed", " Proposed ", "proposed"])
      expect(isProposedTask({ statusText })).toBe(true);
    for (const statusText of [
      "🔵 Research",
      "Not proposed",
      "🟡 Not started",
      "✅ Done",
      "🔴 Blocked",
    ])
      expect(isProposedTask({ statusText })).toBe(false);
    expect(canReviewTaskProposal(task)).toBe(true);
    expect(
      canReviewTaskProposal({
        ...task,
        kanban: makeKanbanMetadata({ warnings: ["Unsupported schema3"] }),
      }),
    ).toBe(false);
    expect(canReviewTaskProposal({ ...task, kanban: { schemaVersion: 3, warnings: [] } })).toBe(
      false,
    );
  });

  it("launches the exact task with review-only prompt, preserving persisted state", async () => {
    const { result, store, openPiSession } = setup();
    const before = structuredClone(store.getState().workspace.summary);
    await act(() => result.current.reviewTaskProposal(task));
    expect(openPiSession).toHaveBeenCalledTimes(1);
    expect(openPiSession).toHaveBeenCalledWith(
      expect.objectContaining({
        label: "Review proposal · T0001",
        shellContext: { epicId: "E0001", epicPath: "/ws/epics/E0001-test", taskPath: task.path },
        initialPrompt: expect.stringContaining("review-only session"),
      }),
    );
    const prompt = buildProposedTaskReviewPrompt("/ws", task);
    expect(prompt).toContain("legacy Proposed-task review-only session");
    expect(prompt).toContain("New Proposed publication is retired");
    expect(prompt).toContain("saved requirement for joint approval");
    expect(prompt).not.toContain("--status proposed");
    expect(prompt).toContain("Target layer and Cost estimate");
    expect(prompt).toContain("separate normal Start");
    expect(prompt).toContain("Do not implement");
    expect(store.getState().workspace.summary).toEqual(before);
  });

  it.each(["workspace", "deleted", "approved", "unsupported", "identity"])(
    "rejects stale %s without launching or changing status",
    async (scenario) => {
      const { result, store, openPiSession } = setup();
      const changed =
        scenario === "deleted"
          ? []
          : [
              {
                ...task,
                statusText: scenario === "approved" ? "🟡 Not started" : task.statusText,
                id: scenario === "identity" ? "T0002" : task.id,
                kanban:
                  scenario === "unsupported"
                    ? makeKanbanMetadata({ warnings: ["Unsupported schema"] })
                    : null,
              },
            ];
      const snapshot = makePivanWorkspaceWithTasks(changed, {
        root: scenario === "workspace" ? "/other" : "/ws",
      });
      vi.mocked(scanCurrentWorkspace).mockResolvedValue(snapshot);
      const before = structuredClone(store.getState().workspace.summary);
      await act(async () => {
        await expect(result.current.reviewTaskProposal(task)).rejects.toThrow();
      });
      expect(openPiSession).not.toHaveBeenCalled();
      expect(store.getState().workspace.summary).toEqual(before);
    },
  );

  it("rejects a selected-workspace switch during scan even if the scan returned old context", async () => {
    const { result, store, openPiSession } = setup();
    vi.mocked(scanCurrentWorkspace).mockImplementation(async () => {
      store.dispatch(workspaceLoaded(makePivanWorkspaceWithTasks([], { root: "/other" })));
      return workspace;
    });
    await act(async () => {
      await expect(result.current.reviewTaskProposal(task)).rejects.toThrow("workspace changed");
    });
    expect(openPiSession).not.toHaveBeenCalled();
  });

  it("coalesces duplicate clicks, focuses its existing review, and retries a closed/error tab", async () => {
    const { result, rerender, props, openPiSession, selectPiSession } = setup();
    let resolve!: (value: typeof workspace) => void;
    vi.mocked(scanCurrentWorkspace).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    await act(async () => {
      const first = result.current.reviewTaskProposal(task);
      await result.current.reviewTaskProposal(task);
      resolve(workspace);
      await first;
    });
    expect(openPiSession).toHaveBeenCalledTimes(1);
    vi.mocked(scanCurrentWorkspace).mockResolvedValue(workspace);
    rerender({
      ...props,
      tabs: [
        {
          sessionId: "review-1",
          cockpitSessionId: 4,
          label: "Review proposal · T0001",
          status: "idle",
          isActive: false,
        },
      ],
    });
    await act(() => result.current.reviewTaskProposal(task));
    expect(selectPiSession).toHaveBeenCalledWith("review-1", { showSession: true });
    expect(openPiSession).toHaveBeenCalledTimes(1);
    rerender({ ...props, tabs: [] });
    await act(() => result.current.reviewTaskProposal(task));
    expect(openPiSession).toHaveBeenCalledTimes(2);
    rerender({
      ...props,
      tabs: [
        {
          sessionId: "review-1",
          cockpitSessionId: 4,
          label: "Review proposal · T0001",
          status: "error",
          isActive: false,
        },
      ],
    });
    await act(() => result.current.reviewTaskProposal(task));
    expect(openPiSession).toHaveBeenCalledTimes(3);
  });

  it.each(["connecting", "connected", "running", "idle"])(
    "reactively hides an exact %s review, including unselected sessions",
    async (status) => {
      const { result, rerender, props } = setup();
      // A misleading ordinary/manual tab alone is not review provenance.
      rerender({ ...props, tabs: [{ ...reviewTab, status }] });
      expect(result.current.openProposalReviewTaskPaths.size).toBe(0);
      await act(() => result.current.reviewTaskProposal(task));
      expect(result.current.openProposalReviewTaskPaths.has(task.path)).toBe(true);
      rerender({ ...props, tabs: [{ ...reviewTab, status, isActive: true }] });
      expect(result.current.openProposalReviewTaskPaths.has(task.path)).toBe(true);
    },
  );

  it.each(["closed", "error", "disconnected", "renamed", "reassigned"])(
    "restores availability on %s and allows a deliberate fresh review",
    async (scenario) => {
      const { result, rerender, props, store, openPiSession } = setup();
      await act(() => result.current.reviewTaskProposal(task));
      rerender({ ...props, tabs: [reviewTab] });
      expect(result.current.openProposalReviewTaskPaths.has(task.path)).toBe(true);
      if (scenario === "reassigned") {
        act(() => store.dispatch(taskRemembered({ sessionId: 4, taskPath: "/ws/other" })));
      } else {
        rerender({
          ...props,
          tabs:
            scenario === "closed"
              ? []
              : [
                  {
                    ...reviewTab,
                    label: scenario === "renamed" ? "Renamed" : reviewTab.label,
                    status: scenario === "renamed" ? "idle" : scenario,
                  },
                ],
        });
      }
      expect(result.current.openProposalReviewTaskPaths.size).toBe(0);
      await act(() => result.current.reviewTaskProposal(task));
      expect(openPiSession).toHaveBeenCalledTimes(2);
    },
  );

  it("keeps same-ID foreign epic/workspace and ordinary sessions isolated", async () => {
    const { result, rerender, props, store } = setup();
    await act(() => result.current.reviewTaskProposal(task));
    rerender({ ...props, tabs: [reviewTab] });
    const foreign = { ...task, path: "/ws/epics/E0002-other/T0001-proposal" };
    expect(result.current.openProposalReviewTaskPaths.has(task.path)).toBe(true);
    expect(result.current.openProposalReviewTaskPaths.has(foreign.path)).toBe(false);
    act(() => store.dispatch(taskRemembered({ sessionId: 4, taskPath: foreign.path })));
    expect(result.current.openProposalReviewTaskPaths.size).toBe(0);
    act(() => store.dispatch(taskRemembered({ sessionId: 4, taskPath: task.path })));
    expect(result.current.openProposalReviewTaskPaths.has(task.path)).toBe(true);
    rerender({ ...props, workspaceRoot: "/other", tabs: [reviewTab] });
    expect(result.current.openProposalReviewTaskPaths.size).toBe(0);
    rerender({ ...props, tabs: [{ ...reviewTab, sessionId: "ordinary" }] });
    expect(result.current.openProposalReviewTaskPaths.size).toBe(0);
  });

  it("rechecks current tabs after an awaited scan rather than focusing a closed review", async () => {
    const { result, rerender, props, openPiSession, selectPiSession } = setup();
    await act(() => result.current.reviewTaskProposal(task));
    rerender({ ...props, tabs: [reviewTab] });
    let resolve!: (value: typeof workspace) => void;
    vi.mocked(scanCurrentWorkspace).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const pending = result.current.reviewTaskProposal(task);
    rerender({ ...props, tabs: [] });
    await act(async () => {
      resolve(workspace);
      await pending;
    });
    expect(selectPiSession).not.toHaveBeenCalled();
    expect(openPiSession).toHaveBeenCalledTimes(2);
    expect(result.current.openProposalReviewTaskPaths.size).toBe(0);
  });

  it("preserves the live duplicate guard even for a stale captured callback", async () => {
    const { result, rerender, props, openPiSession, selectPiSession } = setup();
    const staleReview = result.current.reviewTaskProposal;
    await act(() => staleReview(task));
    rerender({ ...props, tabs: [reviewTab] });
    await act(() => staleReview(task));
    expect(openPiSession).toHaveBeenCalledTimes(1);
    expect(selectPiSession).toHaveBeenCalledWith("review-1", { showSession: true });
  });

  it("cancels pending review on unmount and does not resurrect it", async () => {
    const { result, unmount, openPiSession } = setup();
    let resolve!: (value: typeof workspace) => void;
    vi.mocked(scanCurrentWorkspace).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const pending = result.current.reviewTaskProposal(task);
    unmount();
    resolve(workspace);
    await pending;
    expect(openPiSession).not.toHaveBeenCalled();
    expect(result.current.openProposalReviewTaskPaths.size).toBe(0);
  });

  it("handles failed scan/null launch without any proposal mutation", async () => {
    const { result, store, openPiSession } = setup();
    const before = structuredClone(store.getState().workspace.summary);
    vi.mocked(scanCurrentWorkspace).mockRejectedValueOnce(new Error("Scan unavailable"));
    await act(async () => {
      await expect(result.current.reviewTaskProposal(task)).rejects.toThrow("Scan unavailable");
    });
    openPiSession.mockReturnValueOnce(null);
    await act(async () => {
      await expect(result.current.reviewTaskProposal(task)).rejects.toThrow("could not be opened");
    });
    expect(store.getState().workspace.summary).toEqual(before);
    expect(result.current.openProposalReviewTaskPaths.size).toBe(0);
    await act(() => result.current.reviewTaskProposal(task));
    expect(openPiSession).toHaveBeenCalledTimes(2);
  });

  it("rejects foreign paths and misleading task identity before scan", () => {
    expect(() => buildProposedTaskReviewPrompt("/other", task)).toThrow();
    expect(() => buildProposedTaskReviewPrompt("/ws", { ...task, id: "T0002" })).toThrow();
    expect(() =>
      buildProposedTaskReviewPrompt("/ws", {
        ...task,
        path: "/ws/epics/E0001-test/../T0001-proposal",
      }),
    ).toThrow();
  });
});

describe("connected proposal review presentation", () => {
  it("wires the reactive launch projection through app composition to both surfaces across remount and restoration", async () => {
    localStorage.clear();
    const other = { ...task, id: "T0002", slug: "other", path: "/ws/epics/E0001-test/T0002-other" };
    const ready = {
      ...task,
      id: "T0003",
      slug: "ready",
      path: "/ws/epics/E0001-test/T0003-ready",
      statusText: "🟡 Not started",
      taskCreationState: "finalized" as const,
    };
    const summary = makePivanWorkspaceWithTasks([task, other, ready], { root: "/ws" });
    vi.mocked(scanCurrentWorkspace).mockResolvedValue(summary);
    const store = createTestStore();
    store.dispatch(workspaceLoaded(summary));
    const openPiSession = vi.fn(() => "review-1");
    const noop = vi.fn();
    function ConnectedBoard({ tabs }: { tabs: EditorPiSessionLaunchActionsInput["tabs"] }) {
      const [visible, setVisible] = useState(true);
      const actions = useEditorPiSessionLaunchActions({
        workspaceRoot: "/ws",
        allReposGitStatus: null,
        harnessDivergenceIndicator: { visible: false },
        workspaceCiMonitorRecord: null,
        ciMonitorInFlight: false,
        ciMonitorLastSweepAt: null,
        ciMonitorLastError: null,
        hideKanbanBoard: noop,
        openPiSession,
        selectPiSession: noop,
        tabs,
      });
      return (
        <>
          <button onClick={() => setVisible(!visible)}>Toggle board fixture</button>
          {visible && (
            <EditorKanbanBoard
              hideBoard={noop}
              onRemoteCiRepair={noop}
              onFilterToolbarStateChange={noop}
              onReviewProposal={actions.reviewTaskProposal}
              openProposalReviewTaskPaths={actions.openProposalReviewTaskPaths}
            />
          )}
        </>
      );
    }
    const view = (tabs: EditorPiSessionLaunchActionsInput["tabs"]) => (
      <Provider store={store}>
        <ConnectedBoard tabs={tabs} />
      </Provider>
    );
    const { rerender } = render(view([]));
    const targetCard = () =>
      screen.getAllByTestId("kanban-card").find((card) => within(card).queryByText("T0001"))!;
    const otherCard = () =>
      screen.getAllByTestId("kanban-card").find((card) => within(card).queryByText("T0002"))!;
    const showDetails = () =>
      fireEvent.click(within(targetCard()).getByRole("button", { name: "Details" }));
    showDetails();
    expect(
      within(screen.getByLabelText("Kanban task detail")).getByRole("button", {
        name: "Review proposal",
      }),
    ).toBeInTheDocument();
    expect(within(targetCard()).queryByRole("button", { name: "Start task" })).toBeNull();
    fireEvent.click(within(targetCard()).getByRole("button", { name: "Review proposal" }));
    await waitFor(() => expect(openPiSession).toHaveBeenCalledTimes(1));
    rerender(view([{ ...reviewTab, status: "connecting" }]));
    const assertHidden = () => {
      expect(within(targetCard()).queryByRole("button", { name: "Review proposal" })).toBeNull();
      expect(
        within(screen.getByLabelText("Kanban task detail")).queryByRole("button", {
          name: "Review proposal",
        }),
      ).toBeNull();
      expect(
        within(otherCard()).getByRole("button", { name: "Review proposal" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Start task" })).toBeEnabled();
    };
    assertHidden();
    rerender(view([reviewTab]));
    assertHidden();
    fireEvent.click(screen.getByRole("button", { name: "Toggle board fixture" }));
    fireEvent.click(screen.getByRole("button", { name: "Toggle board fixture" }));
    showDetails();
    assertHidden();
    for (const tabs of [
      [],
      [{ ...reviewTab, status: "error" }],
      [{ ...reviewTab, status: "disconnected" }],
    ]) {
      rerender(view(tabs));
      expect(
        within(targetCard()).getByRole("button", { name: "Review proposal" }),
      ).toBeInTheDocument();
      expect(
        within(screen.getByLabelText("Kanban task detail")).getByRole("button", {
          name: "Review proposal",
        }),
      ).toBeInTheDocument();
      expect(within(targetCard()).queryByRole("button", { name: "Start task" })).toBeNull();
    }
    expect(store.getState().workspace.summary).toEqual(summary);
  });
});
