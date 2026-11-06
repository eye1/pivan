import type {
  KanbanRemoteCi,
  KanbanRemoteCiRequest,
  KanbanRemoteCiRunHistory,
  KanbanRemoteCiWorkflow,
} from "../../../shared/kanban";

// Projection only: raw IDs, requirements, observations and repair authority stay
// with their original records. Unknown identity never groups by display name.
function stable(value: unknown): string {
  if (Array.isArray(value)) return JSON.stringify(value.map(stable));
  if (value && typeof value === "object")
    return JSON.stringify(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, stable(entry)]),
    );
  return JSON.stringify(value);
}

function workflowEqual(a: KanbanRemoteCiWorkflow, b: KanbanRemoteCiWorkflow) {
  return (
    (["name", "path", "id"] as const).every((key) => !a[key] || !b[key] || a[key] === b[key]) &&
    (["name", "path", "id"] as const).some((key) => a[key] && a[key] === b[key])
  );
}

function without(value: object, keys: string[]) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
}

// Presentation admission only. Native inspection still freshly binds the
// original task, current run/attempt/jobs and every action control.
export function remoteCiHasRepairRun(request: KanbanRemoteCiRequest): boolean {
  const observation = request.lastObservation;
  const id = observation?.runId;
  return (
    request.state === "failed" &&
    typeof id === "number" &&
    Number.isSafeInteger(id) &&
    id > 0 &&
    Boolean(observation?.branch) &&
    /^[a-f0-9]{40}$/.test(request.requiredSha) &&
    /^[a-f0-9]{40}$/.test(observation?.headSha ?? "") &&
    observation?.runUrl ===
      `https://github.com/${request.repository.owner}/${request.repository.name}/actions/runs/${id}`
  );
}

export function remoteCiRequestAttempt(
  request: KanbanRemoteCiRequest,
  history: KanbanRemoteCiRunHistory[],
) {
  const observation = request.lastObservation;
  if (!observation?.runId || !observation.headSha || !observation.branch) return null;
  const matches = history.filter(
    (run) =>
      run.requestIds.includes(request.requestId) &&
      run.runId === observation.runId &&
      run.headSha === observation.headSha &&
      run.branch === observation.branch &&
      run.status === observation.status &&
      run.conclusion === observation.conclusion &&
      stable(run.checks) === stable(observation.checks),
  );
  const attempts = new Set(matches.map((run) => run.attempt));
  if (attempts.size !== 1) return null;
  const attempt = matches[0]?.attempt;
  return attempt && attempt > 0 ? attempt : null;
}

function equivalent(
  a: KanbanRemoteCiRequest,
  b: KanbanRemoteCiRequest,
  history: KanbanRemoteCiRunHistory[],
) {
  if (a.kind !== "base" || b.kind !== "base" || !workflowEqual(a.workflow, b.workflow))
    return false;
  const attempt = remoteCiRequestAttempt(a, history);
  if (attempt === null || attempt !== remoteCiRequestAttempt(b, history)) return false;
  const optional = [
    "requestId",
    "repository",
    "workflow",
    "requiredChecks",
    "registeredAt",
    "lastObservation",
    "enrollmentIdentity",
  ];
  return (
    stable(without(a, optional)) === stable(without(b, optional)) &&
    stable(without(a.repository, ["label"])) === stable(without(b.repository, ["label"])) &&
    stable(without(a.workflow, ["name", "path", "id"])) ===
      stable(without(b.workflow, ["name", "path", "id"])) &&
    stable(without(a.lastObservation ?? {}, ["observedAt"])) ===
      stable(without(b.lastObservation ?? {}, ["observedAt"]))
  );
}

export function remoteCiRequestGroups(remote: KanbanRemoteCi): KanbanRemoteCiRequest[][] {
  const groups: KanbanRemoteCiRequest[][] = [];
  for (const request of remote.activeRequests) {
    // Pairwise matching avoids transitive coalescing through a sparse descriptor.
    const group = groups.find((items) =>
      items.every((item) => equivalent(item, request, remote.runHistory)),
    );
    if (group) group.push(request);
    else groups.push([request]);
  }
  return groups;
}

function historyFacts(run: KanbanRemoteCiRunHistory) {
  return {
    ...without(run, ["observedAt", "requestIds", "repository", "workflow", "enrollmentIdentity"]),
    ...(run.coverage ? { coverage: without(run.coverage, ["requiredChecks"]) } : {}),
  };
}

export function remoteCiHistoryGroups(
  history: KanbanRemoteCiRunHistory[],
): KanbanRemoteCiRunHistory[][] {
  const groups: KanbanRemoteCiRunHistory[][] = [];
  for (const run of history) {
    const group =
      run.runId && run.attempt && run.attempt > 0
        ? groups.find((items) =>
            items.every(
              (item) =>
                workflowEqual(item.workflow, run.workflow) &&
                stable(historyFacts(item)) === stable(historyFacts(run)) &&
                stable(without(item.repository, ["label"])) ===
                  stable(without(run.repository, ["label"])) &&
                stable(without(item.workflow, ["name", "path", "id"])) ===
                  stable(without(run.workflow, ["name", "path", "id"])),
            ),
          )
        : undefined;
    if (group) group.push(run);
    else groups.push([run]);
  }
  return groups;
}
