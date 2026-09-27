import { describe, expect, it } from "vitest";
import { buildKanbanSchedulerFiles } from "../features/kanban/model/kanbanMetadataWriter";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import { parseKanbanJsonContent } from "../features/kanban/model/kanbanJson";
import type { BuildKanbanSchedulerFilesInput } from "../features/kanban/domain/schedulerTypes";
import { makeEpicSummary, makeTaskSummary } from "./factories";

const request: BuildKanbanSchedulerFilesInput["request"] = {
  runState: "running",
  runId: "run-1",
  attempt: 1,
  controller: "test",
  nextAction: "Continue work",
  resumePrompt: "Resume work",
  traceSummary: "Heartbeat",
  evidence: "Generic running bookkeeping",
};
function build(existingKanbanContent: string | null, override: Partial<typeof request> = {}) {
  return buildKanbanSchedulerFiles({
    task: makeTaskSummary(),
    existingKanbanContent,
    existingTraceContent: "# Trace\n",
    timestamp: "2026-09-27T10:00:00Z",
    request: { ...request, ...override },
  });
}

describe("explicit phase writer/board contract", () => {
  it.each([
    ["QA", "Running", "qa"],
    ["Review/PR", "PR open", "review-pr"],
    ["Review/PR", "Runner merge pending", "review-pr"],
    ["Integrate", "Running", "integrate"],
  ] as const)("preserves %s / %s across generic same-run writes", (lane, substate, boardLane) => {
    const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
    metadata.currentLane = lane;
    metadata.substate = substate;
    metadata.hitlGates = { qaManualSmoke: true, reviewPr: true, deployRelease: false };
    metadata.scheduler!.started = "2026-09-27T09:00:00Z";
    metadata.planningSessionCostUsd = 4;
    const next = parseKanbanJsonContent(build(JSON.stringify(metadata)).kanbanContent)!;
    expect(next.currentLane).toBe(lane);
    expect(next.substate).toBe(substate);
    expect(next.scheduler?.started).toBe(metadata.scheduler?.started);
    expect(next.hitlGates).toEqual(metadata.hitlGates);
    expect(next.transitions).toEqual(metadata.transitions);
    expect(next.planningSessionCostUsd).toBe(4);
    const [card] = deriveKanbanCards([
      makeEpicSummary({
        tasks: [
          makeTaskSummary({
            statusText: "🟡 In progress",
            progressPercent: 100,
            kanban: next,
          }),
        ],
      }),
    ]);
    expect(card?.laneId).toBe(boardLane);
  });

  it("keeps new launch and failed settlement authority", () => {
    const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
    metadata.currentLane = "QA";
    const launch = parseKanbanJsonContent(
      build(JSON.stringify(metadata), {
        runId: "run-2",
        implementationStartedAt: "2026-09-27T10:00:00Z",
      }).kanbanContent,
    )!;
    expect(launch.currentLane).toBe("Coding");
    const failure = parseKanbanJsonContent(
      build(JSON.stringify(metadata), {
        runState: "failed",
        evidence: "Validation failed",
      }).kanbanContent,
    )!;
    expect(failure.currentLane).toBe("Review/PR");
    expect(failure.scheduler?.runState).toBe("failed");
  });

  it("diagnoses contradictory state without turning rounded 100% into Done", () => {
    const metadata = parseKanbanJsonContent(build(null).kanbanContent)!;
    metadata.currentLane = "QA";
    metadata.scheduler!.runState = "failed";
    const [card] = deriveKanbanCards([
      makeEpicSummary({
        tasks: [
          makeTaskSummary({
            statusText: "🟡 In progress",
            progressPercent: 100,
            kanban: metadata,
          }),
        ],
      }),
    ]);
    expect(card?.laneId).toBe("coding");
    expect(card?.laneReason).toContain("conflicts with scheduler failed");
    expect(card?.overlays.qaFailed).toBe(true);
  });
});
