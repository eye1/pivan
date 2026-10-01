// Cross-language integration fixture: actual frontend worker writer, no native grants.
import { readFileSync } from "node:fs";
import { buildKanbanSchedulerFiles } from "../../../../src/features/kanban/model/kanbanMetadataWriter";
import type { KanbanMetadata } from "../../../../src/shared/kanban";

const metadata = JSON.parse(readFileSync(0, "utf8")) as KanbanMetadata;
const worker = metadata.scheduler;
if (!worker?.runId || !worker.taskPath || metadata.schemaVersion !== 3) {
  throw new Error("Disposable v3 bound worker required");
}
const files = buildKanbanSchedulerFiles({
  task: {
    id: "T0999",
    slug: "fixture",
    path: worker.taskPath,
    statusText: "🟡 In progress",
    taskCreationState: "finalized",
    kanban: metadata,
  },
  existingKanbanContent: JSON.stringify(metadata),
  existingTraceContent: "# Disposable writer trace\n",
  timestamp: "2026-09-27T10:00:00Z",
  request: {
    ...worker,
    runState: "needs-operator",
    runId: worker.runId,
    attempt: worker.attempt ?? 1,
    controller: worker.controller ?? "test",
    nextAction: "Resolve design in this live conversation",
    resumePrompt: "Operator decision required; no new worker",
    traceSummary: "Actual frontend needs-operator event",
    lastOutcome: "Operator design decision required",
    evidence: "Independent phase and physical operator wait",
  },
});
process.stdout.write(files.kanbanContent);
