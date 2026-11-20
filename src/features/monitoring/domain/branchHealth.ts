import type { BranchHealthSnapshot, RemoteCiMonitorSnapshot } from "../../../shared/monitoring";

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
        nullableText(item.path) &&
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
  if (
    !record(row.context) &&
    row.current === false &&
    (row.revision !== null ||
      !["unavailable", "not-configured"].includes(String(row.state)) ||
      Object.keys(row.failures as object).length ||
      (record(row.outcomes) && Object.keys(row.outcomes).length) ||
      (Array.isArray(row.history) && row.history.length))
  )
    return false;
  if (row.state === "not-configured")
    return (
      record(row.configuration) &&
      row.configuration.hostedCi === false &&
      row.configuration.repository === repository &&
      row.configuration.base === name &&
      typeof row.configuration.origin === "string" &&
      ["operator-declared", "provider-discovered"].includes(row.configuration.origin) &&
      Array.isArray(row.configuration.checks) &&
      row.configuration.checks.length === 0 &&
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
    (repo.providerId != null &&
      (!Number.isSafeInteger(repo.providerId) || Number(repo.providerId) <= 0)) ||
    seen.has(repo.repository) ||
    (repo.aliases !== undefined &&
      (!Array.isArray(repo.aliases) ||
        !repo.aliases.every(
          (alias) => typeof alias === "string" && /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(alias),
        ) ||
        new Set(repo.aliases).size !== repo.aliases.length)) ||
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
  const branches = repo.branches;
  const latestProjection = Object.values(branches).some(
    (row) => record(row) && row.current === false,
  );
  const winners = new Set<string>();
  return (
    Object.entries(branches).every(([name, row]) => validBranch(name, row, repository)) &&
    Object.entries(repo.contexts).every(([key, row]) => {
      if (!record(row) || !record(row.context)) return false;
      const context = row.context;
      if (latestProjection) {
        const anchor = branches[String(context.ref)];
        const winner = JSON.stringify([context.workflowId, context.ref]);
        const scope = `workflow:${context.workflowId}`;
        if (
          !record(anchor) ||
          anchor.current !== false ||
          anchor.state === "not-configured" ||
          row.current !== true ||
          context.pr !== null ||
          row.branch !== context.ref ||
          typeof context.event !== "string" ||
          context.event.startsWith("pull_request") ||
          !record(row.outcomes) ||
          Object.keys(row.outcomes).length !== 1 ||
          !record(row.outcomes[scope]) ||
          winners.has(winner)
        )
          return false;
        const item = row.outcomes[scope];
        if (
          !Number.isSafeInteger(item.runId) ||
          Number(item.runId) <= 0 ||
          !Number.isSafeInteger(item.attempt) ||
          Number(item.attempt) <= 0 ||
          ![repository, ...(Array.isArray(repo.aliases) ? repo.aliases : [])].some(
            (identity) => item.url === `https://github.com/${identity}/actions/runs/${item.runId}`,
          )
        )
          return false;
        winners.add(winner);
      }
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

function repositoryContexts(repo: BranchHealthSnapshot["repositories"][number]) {
  return [...Object.values(repo.branches), ...Object.values(repo.contexts)];
}

export function currentRepositoryContexts(repo: BranchHealthSnapshot["repositories"][number]) {
  return [
    ...Object.values(repo.branches).filter(
      (row) => row.current !== false && !row.detached && row.state !== "not-configured",
    ),
    ...Object.values(repo.contexts).filter((row) => {
      const context = row.context;
      const branch = context && repo.branches[context.ref];
      return (
        row.current !== false &&
        context &&
        (context.event !== "push" || branch?.current === false) &&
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

export function branchCiLink(url: string | null | undefined): string | undefined {
  return url &&
    /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/(?:commit\/[a-f0-9]{40}|actions\/runs\/\d+(?:\/job\/\d+)?)$/.test(
      url,
    )
    ? url
    : undefined;
}
