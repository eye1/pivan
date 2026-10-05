import { act, renderHook } from "@testing-library/react";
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
import {
  createTestStore,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";

vi.mock("../services/workspace", () => ({ scanCurrentWorkspace: vi.fn() }));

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
