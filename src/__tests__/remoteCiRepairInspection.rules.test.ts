import { expect, it } from "vitest";
import { hasCompleteRepairInspection } from "../features/monitoring/domain/remoteCiRepairInspection";
import type { RemoteCiRepairInspection } from "../shared/monitoring";
import { repairRun as run } from "./factories/remoteCiRepair";

const epic = { path: "/ws/epics/E0005-source", label: "Source" };
const diagnostic = {
  epicPath: "/ws/epics/E0006-other",
  label: "Other",
  kind: "setup-required",
  message: "Check setup.",
} as const;
const withJobs: RemoteCiRepairInspection = {
  scope: run.scope,
  runId: run.runId,
  attempt: run.attempt,
  headSha: run.headSha,
  selection: "selection",
  epics: [epic],
  availableEpics: [epic],
  destinationDiagnostics: [],
  failures: [{ jobId: 1, name: "Tests", jobUrl: "fixture", conclusion: "failure" }],
};
const noJobs = {
  kind: "no-jobs",
  status: "completed",
  conclusion: "failure",
  runUrl: "https://github.com/example/source/actions/runs/42",
  cause: null,
} as const;
const manyEpics = Array.from({ length: 101 }, (_, i) => ({
  path: `${epic.path}-${i}`,
  label: epic.label,
}));
const missingLabel = [{ ...epic, label: "" }];

it.each([
  ["jobs", withJobs],
  ["explicit no-job failure", { ...withJobs, failures: [], runFailure: noJobs }],
  [
    "unavailable owner diagnostics",
    {
      ...withJobs,
      epics: [],
      availableEpics: [],
      destinationDiagnostics: [{ ...diagnostic, kind: "unavailable" as const }],
    },
  ],
])("accepts complete evidence with %s", (_name, fresh) => {
  expect(hasCompleteRepairInspection(run, fresh)).toBe(true);
});

it.each<[string, Record<string, unknown>]>([
  ["incompatible scope", { scope: undefined }],
  ["different run", { runId: 43 }],
  ["different attempt", { attempt: 3 }],
  ["different head", { headSha: "b".repeat(40) }],
  ["empty selection", { selection: "" }],
  ["missing job inventory", { failures: undefined }],
  ["bare empty inventory", { failures: [] }],
  ["contradictory jobs and run failure", { runFailure: noJobs }],
  ["wrong run failure kind", { failures: [], runFailure: { ...noJobs, kind: "other" } }],
  ["unfinished run", { failures: [], runFailure: { ...noJobs, status: "in_progress" } }],
  ["non-adverse conclusion", { failures: [], runFailure: { ...noJobs, conclusion: "success" } }],
  ["invented cause", { failures: [], runFailure: { ...noJobs, cause: "guessed" } }],
  [
    "foreign run URL",
    { failures: [], runFailure: { ...noJobs, runUrl: "https://example.invalid" } },
  ],
  ["missing epics", { epics: undefined }],
  ["missing available epics", { availableEpics: undefined }],
  ["too many epics", { epics: manyEpics, availableEpics: manyEpics }],
  ["duplicate owner", { epics: [epic, epic], availableEpics: [epic, epic] }],
  [
    "owner missing path",
    { epics: [{ ...epic, path: "" }], availableEpics: [{ ...epic, path: "" }] },
  ],
  ["owner missing label", { epics: missingLabel, availableEpics: missingLabel }],
  ["different available owners", { availableEpics: [] }],
  ["missing diagnostics", { destinationDiagnostics: undefined }],
  [
    "too many diagnostics",
    { destinationDiagnostics: Array.from({ length: 101 }, () => diagnostic) },
  ],
  ["diagnostic missing path", { destinationDiagnostics: [{ ...diagnostic, epicPath: "" }] }],
  ["diagnostic missing label", { destinationDiagnostics: [{ ...diagnostic, label: "" }] }],
  ["diagnostic missing message", { destinationDiagnostics: [{ ...diagnostic, message: "" }] }],
  [
    "oversized diagnostic",
    { destinationDiagnostics: [{ ...diagnostic, message: "x".repeat(513) }] },
  ],
  ["selectable diagnostic", { destinationDiagnostics: [{ ...diagnostic, kind: "ready" }] }],
  [
    "diagnostic for verified owner",
    { destinationDiagnostics: [{ ...diagnostic, epicPath: epic.path }] },
  ],
])("rejects %s before the dialog can submit", (_name, patch) => {
  expect(hasCompleteRepairInspection(run, { ...withJobs, ...patch })).toBe(false);
});
