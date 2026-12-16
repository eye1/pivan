import type { ProtectedRepairRun } from "../../shared/monitoring";

export const repairRun: ProtectedRepairRun = {
  scope: "protected-run-v2",
  repository: "example/source",
  repositoryId: 9,
  runId: 42,
  attempt: 2,
  headSha: "a".repeat(40),
  branch: "main",
  event: "schedule",
  workflowId: 7,
  workflowPath: ".github/workflows/nightly.yaml",
  workflowName: "Nightly",
};
