import { expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { KanbanBoardPane } from "../features/kanban/ui/KanbanBoardPane";
import {
  makeKanbanGuardrail,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { renderWithProviders } from "./test-utils";
import type { KanbanMetadata } from "../shared/kanban";

function scheduler(
  overrides: Partial<NonNullable<KanbanMetadata["scheduler"]>> = {},
): NonNullable<KanbanMetadata["scheduler"]> {
  return {
    runState: "running",
    runId: "fixture",
    attempt: 1,
    controller: "gui-kanban-one-click",
    taskPath: "/ws/task",
    version: null,
    piSession: null,
    piSessionName: null,
    piSessionPath: null,
    continuationOf: null,
    executionModel: null,
    sessionCostUsd: null,
    started: null,
    lastHeartbeat: null,
    pauseRequested: null,
    stopRequested: null,
    stopReason: null,
    lastOutcome: null,
    ...overrides,
  };
}

it("renders incident policy prose without false QA badges while retaining current failures", () => {
  const policy =
    "Missing/unknown/contradictory setup, live contradictions, failed guardrails and real provider/review/protection refusals remain gates.";
  const ids = ["T1625", "T1626", "T1627", "T1628", "T0282"];
  const incidents = ids.map((id) =>
    makeTaskSummary({
      id,
      slug: `incident-${id}`,
      path: `/ws/epics/E0005/${id}-incident`,
      kanban: makeKanbanMetadata({ handoffResumePrompt: policy, scheduler: scheduler() }),
    }),
  );
  const controls = [
    makeTaskSummary({
      id: "T9001",
      slug: "validation-control",
      path: "/ws/epics/E0005/T9001",
      kanban: makeKanbanMetadata({ substate: "Validation failed" }),
    }),
    makeTaskSummary({
      id: "T9002",
      slug: "guardrail-control",
      path: "/ws/epics/E0005/T9002",
      kanban: makeKanbanMetadata({
        guardrails: [makeKanbanGuardrail({ status: "failed", label: "Tests passed" })],
        scheduler: scheduler(),
      }),
    }),
    makeTaskSummary({
      id: "T9003",
      slug: "worker-control",
      path: "/ws/epics/E0005/T9003",
      kanban: makeKanbanMetadata({
        substate: "CI failed",
        scheduler: scheduler({ runState: "failed", lastOutcome: "smoke failed historically" }),
      }),
    }),
    makeTaskSummary({
      id: "T9004",
      slug: "timeout-control",
      path: "/ws/epics/E0005/T9004",
      kanban: makeKanbanMetadata({
        scheduler: scheduler({ runState: "timeout", lastOutcome: "test failed historically" }),
      }),
    }),
  ];
  renderWithProviders(
    <KanbanBoardPane
      workspace={makePivanWorkspaceWithTasks([...incidents, ...controls])}
      selectedTaskPath={null}
      onOpenTask={vi.fn()}
      onOpenArtifact={vi.fn()}
    />,
  );
  for (const slug of [...ids.map((id) => `incident-${id}`), "worker-control", "timeout-control"]) {
    expect(within(screen.getByText(slug).closest("article")!).queryByText("QA failed")).toBeNull();
  }
  for (const slug of ["validation-control", "guardrail-control"]) {
    expect(within(screen.getByText(slug).closest("article")!).getByText("QA failed")).toBeDefined();
  }
});

it.each(["failed", "unavailable"] as const)("keeps CI %s independent from QA", (state) => {
  const task = makeTaskSummary({
    id: "T9010",
    slug: "ci-control",
    path: "/ws/epics/E0005/T9010",
    statusText: "🔴 Blocked",
    kanban: makeKanbanMetadata({
      substate: "Needs operator",
      scheduler: scheduler({ runState: "failed" }),
    }),
  });
  renderWithProviders(
    <KanbanBoardPane
      workspace={makePivanWorkspaceWithTasks([task])}
      selectedTaskPath={null}
      onOpenTask={vi.fn()}
      onOpenArtifact={vi.fn()}
      ciMonitorRecordsByTaskPath={{
        [task.path]: {
          taskPath: task.path,
          prRef: "#10",
          prUrl: null,
          prNumber: 10,
          headRefName: "feature",
          state,
          summary: "CI observation",
          checkedAt: "2026-11-05T20:00:00Z",
          failingChecks: [],
          pendingChecks: [],
          error: null,
        },
      }}
    />,
  );
  const card = within(screen.getByText("ci-control").closest("article")!);
  expect(card.getByText(state === "failed" ? "CI failed" : "CI unavailable")).toBeDefined();
  expect(card.getByText("blocked")).toBeDefined();
  expect(card.queryByText("QA failed")).toBeNull();
});
