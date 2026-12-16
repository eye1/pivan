import type { ProtectedRepairRun, RemoteCiRepairInspection } from "../../../shared/monitoring";

export function hasCompleteRepairInspection(
  run: ProtectedRepairRun,
  fresh: RemoteCiRepairInspection,
) {
  return !(
    fresh.scope !== "protected-run-v2" ||
    fresh.runId !== run.runId ||
    fresh.attempt !== run.attempt ||
    fresh.headSha !== run.headSha ||
    !fresh.selection ||
    !Array.isArray(fresh.failures) ||
    (fresh.failures.length
      ? fresh.runFailure !== undefined
      : fresh.runFailure?.kind !== "no-jobs" ||
        fresh.runFailure.status !== "completed" ||
        !["failure", "timed_out", "action_required"].includes(fresh.runFailure.conclusion) ||
        fresh.runFailure.cause !== null ||
        fresh.runFailure.runUrl !==
          `https://github.com/${run.repository}/actions/runs/${run.runId}`) ||
    !Array.isArray(fresh.epics) ||
    !Array.isArray(fresh.availableEpics) ||
    fresh.epics.length > 100 ||
    new Set(fresh.epics.map((item) => item.path)).size !== fresh.epics.length ||
    fresh.epics.some((item) => !item.path || !item.label) ||
    JSON.stringify(fresh.epics) !== JSON.stringify(fresh.availableEpics) ||
    !Array.isArray(fresh.destinationDiagnostics) ||
    fresh.destinationDiagnostics.length > 100 ||
    fresh.destinationDiagnostics.some(
      (item) =>
        !item.epicPath ||
        !item.label ||
        !item.message ||
        item.message.length > 512 ||
        !["setup-required", "unavailable"].includes(item.kind) ||
        fresh.epics.some((epic) => epic.path === item.epicPath),
    )
  );
}
