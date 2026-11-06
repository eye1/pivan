import type {
  BranchHealthSnapshot,
  ProtectedBranchCi,
  RemoteCiMonitorSnapshot,
} from "../../../shared/monitoring";

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
const states = ["passed", "pending", "failed", "unavailable"];
const optionalText = (value: unknown) => value === undefined || typeof value === "string";
const nullableText = (value: unknown) => value === null || optionalText(value);
const revision = (value: unknown) => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
function outcomes(value: unknown, failed = false, expectedRevision?: unknown): boolean {
  return (
    record(value) &&
    Object.entries(value).every(
      ([scope, item]) =>
        record(item) &&
        item.scope === scope &&
        typeof item.state === "string" &&
        states.includes(item.state) &&
        (!failed || item.state === "failed") &&
        revision(item.revision) &&
        (expectedRevision === undefined || item.revision === expectedRevision) &&
        ["name", "reason"].every((key) => optionalText(item[key])) &&
        nullableText(item.url) &&
        (item.runId === undefined ||
          (Number.isSafeInteger(item.runId) && Number(item.runId) > 0)) &&
        (item.attempt === undefined ||
          (Number.isSafeInteger(item.attempt) && Number(item.attempt) > 0)),
    )
  );
}

function validBranch(name: string, row: unknown, repository: string): boolean {
  if (
    !record(row) ||
    row.branch !== name ||
    row.repository !== repository ||
    typeof row.state !== "string" ||
    ![...states, "not-configured"].includes(row.state) ||
    !outcomes(row.failures, true) ||
    (row.outcomes !== undefined && !outcomes(row.outcomes, false, row.revision)) ||
    (row.history !== undefined &&
      (!Array.isArray(row.history) ||
        !row.history.every(
          (item) =>
            record(item) &&
            typeof item.scope === "string" &&
            typeof item.disposition === "string" &&
            outcomes({ [item.scope]: item }),
        ))) ||
    !nullableText(row.error) ||
    !optionalText(row.checkedAt) ||
    !optionalText(row.attemptedAt) ||
    (row.current !== undefined && typeof row.current !== "boolean") ||
    !optionalText(row.commitUrl) ||
    ["recoveryPending", "detached"].some(
      (key) => row[key] !== undefined && typeof row[key] !== "boolean",
    ) ||
    !(row.revision === null || revision(row.revision))
  )
    return false;
  if (row.state === "not-configured")
    return (
      record(row.configuration) &&
      row.configuration.hostedCi === false &&
      row.configuration.repository === repository &&
      row.configuration.base === name &&
      typeof row.configuration.source === "string" &&
      !row.error &&
      Object.keys(row.failures as object).length === 0 &&
      (!row.outcomes || Object.keys(row.outcomes as object).length === 0)
    );
  return !(
    row.state === "passed" &&
    (!revision(row.revision) ||
      !record(row.outcomes) ||
      !Object.keys(row.outcomes).length ||
      Object.keys(row.failures as object).length ||
      row.error ||
      Object.values(row.outcomes).some((item) => !record(item) || item.state !== "passed"))
  );
}

function validRepository(repo: unknown, seen: Set<string>): boolean {
  if (
    !record(repo) ||
    typeof repo.repository !== "string" ||
    seen.has(repo.repository) ||
    !record(repo.branches) ||
    !record(repo.contexts) ||
    !record(repo.eligibility) ||
    !["active", "inactive", "unknown"].includes(String(repo.eligibility.state)) ||
    typeof repo.eligibility.checkedAt !== "string" ||
    !Array.isArray(repo.eligibility.references) ||
    !repo.eligibility.references.every(
      (ref) =>
        record(ref) &&
        typeof ref.taskPath === "string" &&
        typeof ref.status === "string" &&
        nullableText(ref.closedAt) &&
        nullableText(ref.base),
    ) ||
    !nullableText(repo.error) ||
    !nullableText(repo.eventError) ||
    !optionalText(repo.attemptedAt) ||
    !optionalText(repo.discoveredAt)
  )
    return false;
  seen.add(repo.repository);
  const repository = repo.repository;
  return (
    Object.entries(repo.branches).every(([name, row]) => validBranch(name, row, repository)) &&
    Object.entries(repo.contexts).every(([key, row]) => {
      if (!record(row) || !record(row.context)) return false;
      const context = row.context;
      return (
        Number.isSafeInteger(context.workflowId) &&
        Number(context.workflowId) > 0 &&
        typeof context.event === "string" &&
        Boolean(context.event) &&
        typeof context.ref === "string" &&
        Boolean(context.ref) &&
        (context.pr === null || (Number.isSafeInteger(context.pr) && Number(context.pr) > 0)) &&
        JSON.stringify([context.workflowId, context.event, context.ref, context.pr]) === key &&
        row.state !== "not-configured" &&
        !(row.current === false && record(row.failures) && Object.keys(row.failures).length > 0) &&
        typeof row.branch === "string" &&
        validBranch(row.branch, row, repository)
      );
    })
  );
}

function validTask(task: unknown): boolean {
  return !(
    !record(task) ||
    typeof task.taskPath !== "string" ||
    typeof task.repository !== "string" ||
    !optionalText(task.diagnostic) ||
    !nullableText(task.prUrl) ||
    !nullableText(task.base) ||
    !nullableText(task.revision) ||
    !(task.pr === null || (Number.isSafeInteger(task.pr) && Number(task.pr) > 0)) ||
    (task.kind !== undefined &&
      (typeof task.kind !== "string" || !["delivery", "requested-revision"].includes(task.kind))) ||
    !(
      task.result === null ||
      (record(task.result) &&
        typeof task.result.state === "string" &&
        ["passed", "failed"].includes(task.result.state) &&
        typeof task.result.checkedAt === "string" &&
        revision(task.result.revision) &&
        revision(task.result.deliveredRevision) &&
        outcomes(task.result.outcomes, false, task.result.revision) &&
        record(task.result.outcomes) &&
        Object.keys(task.result.outcomes).length > 0 &&
        ["exact", "later-included-recovery"].includes(String(task.result.relation)))
    )
  );
}

/** Explicit version boundary; old task-request totals are never branch health. */
export function branchHealth(
  snapshot: RemoteCiMonitorSnapshot | null,
): BranchHealthSnapshot | null {
  const value = snapshot?.raw;
  if (
    !record(value) ||
    value.schemaVersion !== 2 ||
    value.workspace !== snapshot?.workspaceRoot ||
    typeof value.checkedAt !== "string" ||
    !nullableText(value.error) ||
    typeof value.selectionIncomplete !== "boolean" ||
    !Array.isArray(value.repositories) ||
    !Array.isArray(value.tasks) ||
    !record(value.summary) ||
    (value.diagnostics !== undefined &&
      (!Array.isArray(value.diagnostics) ||
        !value.diagnostics.every(
          (item) =>
            record(item) && typeof item.path === "string" && typeof item.reason === "string",
        )))
  )
    return null;
  const summary = value.summary;
  if (
    [
      "enrolledRepositories",
      "activeRepositories",
      "retained",
      "notConfigured",
      "branches",
      "attention",
      "pending",
      "unavailable",
    ].some((key) => !Number.isSafeInteger(summary[key]) || Number(summary[key]) < 0)
  )
    return null;
  const seen = new Set<string>();
  if (
    !value.repositories.every((repo) => validRepository(repo, seen)) ||
    !value.tasks.every(validTask)
  )
    return null;
  const health = value as unknown as BranchHealthSnapshot;
  const eligible = health.repositories.filter((repo) => repo.eligibility.state === "active");
  const active = eligible.filter(monitoredRepository);
  const rows = active.flatMap(currentRepositoryContexts);
  const expected = {
    enrolledRepositories: health.repositories.length,
    activeRepositories: active.length,
    branches: rows.length,
    attention: rows.filter((row) => row.state === "failed" || Object.keys(row.failures).length)
      .length,
    pending: rows.filter((row) => row.state === "pending").length,
    unavailable:
      Number(Boolean(health.selectionIncomplete)) +
      rows.filter((row) => row.state === "unavailable").length +
      active.filter((repo) => repo.error || repo.eventError).length +
      health.repositories.filter((repo) => repo.eligibility.state === "unknown").length,
    notConfigured: eligible
      .flatMap((repo) => Object.values(repo.branches))
      .filter((row) => row.state === "not-configured").length,
    retained: health.repositories
      .filter((repo) => !active.includes(repo))
      .flatMap(repositoryContexts)
      .filter((row) => Object.keys(row.failures).length).length,
  };
  return Object.entries(expected).every(([key, count]) => summary[key] === count) ? health : null;
}

export function repositoryContexts(repo: BranchHealthSnapshot["repositories"][number]) {
  return [...Object.values(repo.branches), ...Object.values(repo.contexts)];
}

export function currentRepositoryContexts(repo: BranchHealthSnapshot["repositories"][number]) {
  return [
    ...Object.values(repo.branches).filter(
      (row) => !row.detached && row.state !== "not-configured",
    ),
    ...Object.values(repo.contexts).filter((row) => {
      const context = row.context;
      const branch = context && repo.branches[context.ref];
      return (
        row.current !== false &&
        context &&
        context.event !== "push" &&
        !context.event.startsWith("pull_request") &&
        context.pr === null &&
        branch &&
        !branch.detached &&
        branch.state !== "not-configured"
      );
    }),
  ];
}

export function monitoredRepository(repo: BranchHealthSnapshot["repositories"][number]) {
  const rows = Object.values(repo.branches);
  return Boolean(
    repo.error ||
    repo.eventError ||
    currentRepositoryContexts(repo).length ||
    (!rows.length && !repo.discoveredAt),
  );
}

export function branchDisplayName(row: ProtectedBranchCi): string {
  if (!row.context) return row.branch;
  const event =
    row.context.event === "schedule"
      ? "Scheduled"
      : row.context.event === "workflow_dispatch"
        ? "Manual"
        : row.context.event.replace(/_/g, " ");
  return `${event} · ${row.context.ref}`;
}

export function branchStateLabel(row: ProtectedBranchCi, observationUnavailable = false): string {
  if (row.state === "not-configured" && !observationUnavailable) return "Not configured · N/A";
  if (row.detached) return "Unavailable · branch detached";
  if (observationUnavailable || row.state === "unavailable")
    return Object.keys(row.failures).length ? "Unavailable · failure retained" : "Unavailable";
  if (row.state === "pending" && row.recoveryPending) return "Recovery pending";
  if (Object.keys(row.failures).length) return "Failed";
  return row.state === "passed" ? "Passed" : row.state === "pending" ? "Pending" : "Unavailable";
}

export function retainedBranchFailures(row: ProtectedBranchCi) {
  return Object.values(row.failures).filter((failure) => {
    const current = row.outcomes?.[failure.scope];
    return (
      !current ||
      current.state !== "failed" ||
      ["revision", "runId", "attempt"].some(
        (key) => current[key as keyof typeof current] !== failure[key as keyof typeof failure],
      )
    );
  });
}

export function branchCiLink(url: string | null | undefined): string | undefined {
  return url &&
    /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/(?:commit\/[a-f0-9]{40}|actions\/runs\/\d+(?:\/job\/\d+)?)$/.test(
      url,
    )
    ? url
    : undefined;
}
