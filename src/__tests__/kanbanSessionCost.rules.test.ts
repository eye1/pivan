import { expect, it } from "vitest";
import { buildKanbanSchedulerFiles } from "../features/kanban/model/kanbanMetadataWriter";
import { parseKanbanJsonContent } from "../features/kanban/model/kanbanJson";
import { makeKanbanMetadata, makeKanbanScheduler, makeTaskSummary } from "./factories";

const originalPath = "/sessions/original.jsonl";
const original = makeKanbanScheduler({
  runId: "workflow-1",
  attempt: 1,
  piSessionPath: originalPath,
  sessionCostUsd: 1.25,
});

it.each([
  ["replacement", "workflow-2", 2, "/sessions/new.jsonl", null],
  ["resume", "workflow-2", 2, originalPath, 1.25],
  ["new worker without a path", "workflow-2", 2, undefined, null],
  ["same worker update without a path", "workflow-1", 1, undefined, 1.25],
] as const)(
  "keeps saved cost bound to the transcript: %s",
  (_label, runId, attempt, piSessionPath, cost) => {
    const metadata = makeKanbanMetadata({ scheduler: original });
    const saved = buildKanbanSchedulerFiles({
      task: makeTaskSummary({ kanban: metadata }),
      existingKanbanContent: JSON.stringify(metadata),
      existingTraceContent: "# Trace\n",
      timestamp: "2026-06-05T10:15:00Z",
      request: {
        runState: "running",
        runId,
        attempt,
        piSessionPath,
        controller: "gui-kanban-dispatcher",
        nextAction: "Observe run.",
        resumePrompt: "Resume run.",
        evidence: "worker",
        traceSummary: "Worker observed.",
      },
    });
    const record = parseKanbanJsonContent(saved.kanbanContent);
    expect(record?.scheduler?.sessionCostUsd).toBe(cost);
    expect(record?.scheduler?.piSessionPath).toBe(
      piSessionPath ?? (runId === original.runId ? originalPath : null),
    );
    if (runId !== original.runId) {
      expect(record?.historicalExecutionEvidence.at(-1)?.value).toMatchObject({
        piSessionPath: originalPath,
        sessionCostUsd: original.sessionCostUsd,
      });
    }
  },
);
