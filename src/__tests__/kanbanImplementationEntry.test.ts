import { describe, expect, it } from "vitest";
import { buildKanbanSchedulerFiles } from "../lib/kanbanMetadataWriter";
import { parseKanbanJsonContent } from "../lib/kanbanJson";
import { deriveKanbanVelocity } from "../lib/kanbanVelocity";
import type { KanbanSchedulerRunState } from "../lib/kanbanSchedulerTypes";
import {
  makeEpicSummary,
  makeKanbanMetadata,
  makeTaskSummary,
  makeWorkspaceSummary,
} from "./factories";

function update(
  existingKanbanContent: string,
  runState: KanbanSchedulerRunState,
  timestamp: string,
  runId = "run-1",
  controller = "gui-kanban-one-click",
  piSession: string | null = "rpc-1",
  implementationStartedAt: string | undefined = controller === "gui-kanban-one-click" && piSession
    ? timestamp
    : undefined,
) {
  return buildKanbanSchedulerFiles({
    task: makeTaskSummary(),
    existingKanbanContent,
    existingTraceContent: "# Trace",
    timestamp,
    request: {
      runState,
      runId,
      controller,
      attempt: 1,
      piSession,
      implementationStartedAt,
      nextAction: "Execute task",
      resumePrompt: "Resume task",
      traceSummary: "Task run",
      evidence: "Task execution",
    },
  }).kanbanContent;
}

describe("Implementation entry recording", () => {
  it("records actual one-click running entry, not preflight, and retains the first entry across retries", () => {
    let content = JSON.stringify(makeKanbanMetadata({ currentLane: "Intake" }));
    for (const state of ["queued", "preflight", "starting"] as const) {
      content = update(content, state, "2026-07-01T09:00:00Z");
      expect(parseKanbanJsonContent(content)?.transitions).toEqual([]);
    }
    content = update(content, "running", "2026-07-21T10:00:00Z");
    const first = parseKanbanJsonContent(content)?.transitions[0];
    expect(first).toMatchObject({
      at: "2026-07-21T10:00:00Z",
      phase: "implementation",
      fromLane: "Coding",
      toLane: "Coding",
    });
    content = update(content, "running", "2026-07-21T10:15:00Z");
    expect(parseKanbanJsonContent(content)?.transitions).toHaveLength(1);
    content = update(content, "failed", "2026-07-21T10:30:00Z");
    content = update(content, "running", "2026-07-21T11:00:00Z", "run-2");
    const metadata = parseKanbanJsonContent(content)!;
    expect(metadata.transitions).toHaveLength(2);
    expect(metadata.transitions[0]).toEqual(first);
    const model = deriveKanbanVelocity(
      makeWorkspaceSummary({
        epics: [
          makeEpicSummary({
            tasks: [
              makeTaskSummary({
                statusText: "✅ Done",
                completedAt: "2026-07-21T12:00:00Z",
                kanban: metadata,
              }),
            ],
          }),
        ],
      }),
      "daily",
      new Date("2026-07-21T18:00:00Z"),
    );
    expect(model.executionTime).toEqual({
      medianMs: 2 * 60 * 60 * 1000,
      includedCount: 1,
      excludedCount: 0,
    });
  });

  it("does not manufacture evidence without an explicit launch fact", () => {
    const content = JSON.stringify(makeKanbanMetadata());
    const resumed = buildKanbanSchedulerFiles({
      task: makeTaskSummary(),
      existingKanbanContent: content,
      existingTraceContent: "# Trace",
      timestamp: "2026-07-21 10:00",
      request: {
        runState: "running",
        runId: "run-1",
        attempt: 1,
        controller: "gui-kanban-one-click",
        piSession: "rpc-1",
        continuationOf: "old-rpc",
        nextAction: "Resume",
        resumePrompt: "Resume",
        traceSummary: "Resume",
        evidence: "Resume",
      },
    });
    const resumedMetadata = parseKanbanJsonContent(resumed.kanbanContent)!;
    expect(resumedMetadata.transitions).toEqual([]);
    expect(resumedMetadata.scheduler?.started).toBe("2026-07-21T10:00:00Z");
    const model = deriveKanbanVelocity(
      makeWorkspaceSummary({
        epics: [
          makeEpicSummary({
            tasks: [
              makeTaskSummary({
                statusText: "✅ Done",
                completedAt: "2026-07-21T12:00:00Z",
                kanban: resumedMetadata,
              }),
            ],
          }),
        ],
      }),
      "daily",
      new Date("2026-07-21T18:00:00Z"),
    );
    expect(model.executionTime).toEqual({ medianMs: null, includedCount: 0, excludedCount: 1 });
    expect(
      parseKanbanJsonContent(
        update(content, "running", "2026-07-21T10:00:00Z", "run-1", "legacy-scheduler"),
      )?.transitions,
    ).toEqual([]);
    expect(
      parseKanbanJsonContent(
        update(content, "running", "2026-07-21T10:00:00Z", "run-1", "gui-kanban-one-click", null),
      )?.transitions,
    ).toEqual([]);
  });
});
