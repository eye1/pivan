import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { KanbanTaskDetailContent } from "../components/kanban/KanbanTaskDetailContent";
import { deriveKanbanCards } from "../lib/kanbanBoard";
import {
  makeKanbanGuardrail,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories";
import { renderWithProviders } from "./test-utils";

function detailCard(kanban = makeKanbanMetadata(), statusText = "🟡 In progress") {
  const task = makeTaskSummary({ kanban, statusText });
  return deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
}

describe.each(["kanban", "cockpit"] as const)("%s shared Details", (mode) => {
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
