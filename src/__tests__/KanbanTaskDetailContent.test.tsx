import { act, fireEvent, screen, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { describe, expect, it, vi } from "vitest";
import { KanbanTaskDetailContent } from "../features/kanban/ui/KanbanTaskDetailContent";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import {
  makeKanbanGuardrail,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { renderWithProviders } from "./test-utils";

function detailCard(kanban = makeKanbanMetadata(), statusText = "🟡 In progress") {
  const task = makeTaskSummary({ kanban, statusText });
  return deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
}

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe.each(["kanban", "cockpit"] as const)("%s shared Details", (mode) => {
  it.each(["🟡 Not started", "🟡 In progress", "✅ Done"])(
    "has no successor panel or native side effects across updates and selections for %s",
    async (statusText) => {
      vi.useFakeTimers();
      vi.mocked(invoke).mockReset();
      // Even an unavailable runtime must not provoke detail-specific reads/errors.
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command.startsWith("task_successor") || command.startsWith("task_chain"))
          throw new Error("Unsupported successor capability");
        return [];
      });
      const onOpenArtifact = vi.fn();
      const task = makeTaskSummary({
        statusText,
        kanban: makeKanbanMetadata({ successor: "epics/E0001-test/T0002-next" }),
      });
      const candidate = makeTaskSummary({
        id: "T0002",
        path: "/ws/epics/E0001-test/T0002-next",
        statusText: "🟡 Not started",
      });
      const summary = makePivanWorkspaceWithTasks([task, candidate], { root: "/ws" });
      const card = deriveKanbanCards(summary.epics)[0];
      const { store, rerender, unmount, container } = renderWithProviders(
        <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={onOpenArtifact} />,
      );
      const assertDetails = () => {
        expect(screen.queryByRole("region", { name: "Automatic successor" })).toBeNull();
        expect(screen.queryByLabelText("Successor task")).toBeNull();
        expect(
          screen.queryByText(
            /Authorize successor|Refresh handoff|Revoke successor|Checking successor availability|Unsupported successor capability/,
          ),
        ).toBeNull();
        expect(container.querySelector(".kanban-successor-input")).toBeNull();
        expect(screen.getByText("Task brief")).toBeInTheDocument();
        expect(screen.getByText("Task files")).toBeInTheDocument();
        expect(screen.getByRole("region", { name: "PR/CI section" })).toBeInTheDocument();
        expect(container.querySelector(".kanban-task-brief")?.nextElementSibling).toHaveClass(
          "kanban-task-files-section",
        );
        expect(
          vi
            .mocked(invoke)
            .mock.calls.filter(
              ([command]) =>
                command.startsWith("task_successor") || command.startsWith("task_chain"),
            ),
        ).toEqual([]);
      };
      try {
        assertDetails();
        for (const tasks of [[task], [task, candidate], [candidate], []]) {
          act(() =>
            store.dispatch(summaryRefreshed(makePivanWorkspaceWithTasks(tasks, { root: "/ws" }))),
          );
          await act(() => vi.advanceTimersByTimeAsync(1000));
          assertDetails();
        }
        rerender(
          <KanbanTaskDetailContent
            card={deriveKanbanCards(summary.epics)[1]}
            mode={mode}
            onOpenArtifact={onOpenArtifact}
          />,
        );
        act(() =>
          store.dispatch(summaryRefreshed(makePivanWorkspaceWithTasks([], { root: "/other" }))),
        );
        await act(() => vi.advanceTimersByTimeAsync(1000));
        assertDetails();
        fireEvent.click(screen.getByRole("button", { name: "Checklist" }));
        expect(onOpenArtifact).toHaveBeenCalledWith(candidate, "checklist.md");
      } finally {
        unmount();
        vi.useRealTimers();
      }
    },
  );
  it.each([
    ["Intake", "🟡 Not started"],
    ["Done", "✅ Done"],
  ] as const)(
    "omits Start and Done noise in %s while retaining real gates and warnings",
    (lane, status) => {
      const card = detailCard(
        makeKanbanMetadata({
          currentLane: lane,
          guardrails: [makeKanbanGuardrail({ label: "Tests", checked: false, status: "failed" })],
          warnings: ["Completion evidence warning."],
        }),
        status,
      );
      renderWithProviders(
        <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
      );

      expect(screen.queryByRole("button", { name: "Start task" })).toBeNull();
      expect(document.querySelector(".kanban-detail-actions:empty")).toBeNull();
      const blockers = screen.getByLabelText("Current blockers and gates");
      expect(within(blockers).getByText(/guardrail blocks dispatch/)).toBeDefined();
      expect(blockers.textContent).not.toContain("Done lane remains operator-only.");
      expect(blockers.textContent).not.toContain(
        "Task lifecycle status is not dispatchable: ✅ Done.",
      );
      expect(blockers.textContent).not.toContain(
        "Task is already done; autonomous dispatch is not applicable.",
      );
      expect(screen.getByText("Completion evidence warning.")).toBeDefined();
    },
  );

  it("retains progress signals and next-action data for Done cards", () => {
    const task = makeTaskSummary({
      progressPercent: 75,
      kanban: makeKanbanMetadata({
        currentLane: "Done",
        handoffNextAction: "Review close evidence.",
      }),
    });
    const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
    const { container } = renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    expect(
      container.querySelector(".kanban-card-overlays .kanban-progress-badge")?.textContent,
    ).toBe("75%");
    expect(screen.getAllByText("Review close evidence.").length).toBeGreaterThan(0);
  });

  it("omits Start for tasks without policy or session callbacks", () => {
    const task = makeTaskSummary({ kanban: null, statusText: "🟡 Not started" });
    const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
    renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    expect(screen.queryByRole("button", { name: "Start task" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Resume task run" })).toBeNull();
    expect(document.querySelector(".kanban-detail-actions:empty")).toBeNull();
  });

  it("shows proposed-ticket approval copy and approval action without normal Start", () => {
    const task = makeTaskSummary({
      statusText: "🔵 Proposed",
      taskCreationState: "creating",
      kanban: null,
    });
    const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
    const onProposedTaskApproval = vi.fn();
    renderWithProviders(
      <KanbanTaskDetailContent
        card={card}
        mode={mode}
        onOpenArtifact={vi.fn()}
        onProposedTaskApproval={onProposedTaskApproval}
      />,
    );

    expect(screen.getByText(/Review the proposal approval gate/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Start task" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Resume task run" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review proposal" }));
    expect(onProposedTaskApproval).toHaveBeenCalledWith(task);
  });

  it("preserves Resume invocation, saving visibility and error feedback", () => {
    const card = detailCard(
      makeKanbanMetadata({
        scheduler: {
          runState: "running",
          runId: "workflow-resume",
          attempt: 1,
          piSession: "recorded-session cockpit:9",
          piSessionPath: "/fixture/session.jsonl",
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
        },
      }),
    );
    const onResumeDispatcher = vi.fn();
    const props = {
      card,
      mode,
      onOpenArtifact: vi.fn(),
      onResumeDispatcher,
      localResumeSessionPath: "/fixture/session.jsonl",
    };
    const { rerender } = renderWithProviders(<KanbanTaskDetailContent {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Resume task run" }));
    expect(onResumeDispatcher).toHaveBeenCalledWith(card.task);
    rerender(<KanbanTaskDetailContent {...props} dispatcherSaving />);
    expect(screen.queryByRole("button", { name: "Resume task run" })).toBeNull();
    rerender(
      <KanbanTaskDetailContent {...props} dispatcherError="Resume failed: session unavailable." />,
    );
    expect(screen.getByRole("button", { name: "Resume task run" })).toBeEnabled();
    expect(screen.getByText("Resume failed: session unavailable.")).toBeDefined();
  });
});
