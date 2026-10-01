import { describe, expect, it } from "vitest";
import { buildKanbanSchedulerFiles } from "../features/kanban/model/kanbanMetadataWriter";
import { parseKanbanJsonContent } from "../features/kanban/model/kanbanJson";
import {
  deriveKanbanVelocity,
  getDisplayExecutionTimeMedianMs,
} from "../features/kanban/model/kanbanVelocity";
import type { KanbanSchedulerRunState } from "../features/kanban/domain/schedulerTypes";
import {
  makeEpicSummary,
  makeKanbanMetadata,
  makeTaskSummary,
  makeWorkspaceSummary,
} from "./factories/index";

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
  it.each(["daily", "weekly"] as const)(
    "treats reviewed exact and estimated starts identically in %s with the same five-sample floor",
    (mode) => {
      const tasks = Array.from({ length: 5 }, (_, index) =>
        makeTaskSummary({
          statusText: "✅ Done",
          completedAt: "2026-09-21T12:00:00Z",
          kanban: makeKanbanMetadata({
            implementationStartedAt: "2026-09-21T11:00:00Z",
            transitions: [
              {
                at: "2026-09-21T11:00:00Z",
                phase: "implementation",
                fromLane: null,
                toLane: "Coding",
                reason:
                  index % 2 ? "Reviewed recovery (session-estimate)" : "Reviewed recovery (exact)",
                evidence: "Source identity and digest retained for review",
              },
            ],
          }),
        }),
      );
      for (const count of [4, 5]) {
        const model = deriveKanbanVelocity(
          makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks: tasks.slice(0, count) })] }),
          mode,
          new Date("2026-09-21T18:00:00Z"),
        );
        expect(model.grandTotal).toBe(count);
        expect(model.executionTime).toEqual({
          medianMs: 3600000,
          includedCount: count,
          excludedCount: 0,
        });
        expect(getDisplayExecutionTimeMedianMs(model.executionTime)).toBe(
          count === 5 ? 3600000 : null,
        );
      }
    },
  );

  it("records actual one-click running entry, not preflight, and retains the first entry across retries", () => {
    let content = JSON.stringify(
      makeKanbanMetadata({
        currentLane: "Intake",
        substate: "Ready",
        schemaVersion: 3,
        phaseDeclaredAt: null,
        localValidation: { version: 2, legacyFailure: null, requirements: [], observations: [] },
      }),
    );
    for (const state of ["queued", "preflight", "starting"] as const) {
      content = update(content, state, "2026-07-01T09:00:00Z");
      expect(parseKanbanJsonContent(content)?.transitions).toEqual([]);
    }
    content = update(content, "running", "2026-07-21T10:00:00Z");
    const first = parseKanbanJsonContent(content)?.transitions[0];
    expect(first).toMatchObject({
      at: "2026-07-21T10:00:00Z",
      phase: "implementation",
      fromLane: "Intake",
      toLane: "Coding",
    });
    content = update(content, "running", "2026-07-21T10:15:00Z");
    expect(parseKanbanJsonContent(content)?.transitions).toHaveLength(1);
    content = update(content, "failed", "2026-07-21T10:30:00Z");
    content = update(content, "running", "2026-07-21T11:00:00Z", "run-2");
    const metadata = parseKanbanJsonContent(content)!;
    expect(metadata.transitions).toHaveLength(1);
    expect(metadata.phaseDeclaredAt).toBe("2026-07-21T10:00:00Z");
    expect(metadata.transitions[0]).toEqual(first);
    expect(metadata.implementationStartedAt).toBe("2026-07-21T10:00:00Z");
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

  it.each(["2026-07-21 10:00", "2026-02-30T10:00:00Z", "2026-07-21", "2026-07-21T25:00:00Z", ""])(
    "rejects invalid new-launch instant %s without timezone guessing",
    (at) => {
      const content = JSON.stringify(makeKanbanMetadata());
      expect(() => update(content, "running", at)).toThrow(/Implementation-start invariant/);
    },
  );

  it("preserves the canonical first start even without audit transitions", () => {
    const content = update(JSON.stringify(makeKanbanMetadata()), "running", "2026-07-21T10:00:00Z");
    const metadata = JSON.parse(content);
    metadata.transitions = [];
    expect(
      parseKanbanJsonContent(update(JSON.stringify(metadata), "running", "2026-07-21T11:00:00Z"))
        ?.implementationStartedAt,
    ).toBe("2026-07-21T10:00:00Z");
  });

  it("materializes an earlier valid legacy start during a newly accepted launch", () => {
    const metadata = makeKanbanMetadata({
      transitions: [
        { at: "2026-07-21T09:00:00Z", fromLane: "Intake", toLane: "Coding", reason: "Started" },
      ],
    });
    expect(
      parseKanbanJsonContent(update(JSON.stringify(metadata), "running", "2026-07-21T11:00:00Z"))
        ?.implementationStartedAt,
    ).toBe("2026-07-21T09:00:00Z");
  });

  it("does not mistake a legacy reopening for the original implementation start", () => {
    const metadata = makeKanbanMetadata({
      transitions: [
        { at: "2026-07-21T08:00:00Z", fromLane: "Review/PR", toLane: "Done", reason: null },
        {
          at: "2026-07-21T09:00:00Z",
          fromLane: "Done",
          toLane: "Coding",
          reason: "Operator reopened",
        },
      ],
    });
    expect(() => update(JSON.stringify(metadata), "running", "2026-07-21T11:00:00Z")).toThrow(
      /original/i,
    );
    metadata.implementationStartedAt = "2026-07-21T07:00:00Z";
    expect(
      parseKanbanJsonContent(update(JSON.stringify(metadata), "running", "2026-07-21T11:00:00Z"))
        ?.implementationStartedAt,
    ).toBe("2026-07-21T07:00:00Z");
  });

  it("preserves an original legacy start across reordered reopen and retry events", () => {
    const metadata = makeKanbanMetadata({
      transitions: [
        { at: "2026-07-21T09:00:00Z", fromLane: "Done", toLane: "Coding", reason: null },
        { at: "2026-07-21T08:00:00Z", fromLane: "Review/PR", toLane: "Done", reason: null },
        {
          at: "2026-07-21T07:00:00Z",
          phase: "implementation",
          fromLane: null,
          toLane: "Coding",
          reason: null,
        },
      ],
    });
    expect(
      parseKanbanJsonContent(update(JSON.stringify(metadata), "running", "2026-07-21T11:00:00Z"))
        ?.implementationStartedAt,
    ).toBe("2026-07-21T07:00:00Z");
  });

  it("retains a real zero-duration original event without adopting historical estimate policy", () => {
    const metadata = makeKanbanMetadata({
      transitions: [
        {
          at: "2026-07-21T07:00:00Z",
          phase: "implementation",
          fromLane: null,
          toLane: "Coding",
          reason: null,
        },
        { at: "2026-07-21T07:00:00Z", fromLane: "Coding", toLane: "Done", reason: null },
        { at: "2026-07-21T07:00:00Z", fromLane: "Done", toLane: "Done", reason: null },
        { at: "2026-07-21T09:00:00Z", fromLane: "Done", toLane: "Coding", reason: null },
      ],
    });
    expect(
      parseKanbanJsonContent(update(JSON.stringify(metadata), "running", "2026-07-21T11:00:00Z"))
        ?.implementationStartedAt,
    ).toBe("2026-07-21T07:00:00Z");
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
    expect(resumedMetadata.implementationStartedAt).toBeUndefined();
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
