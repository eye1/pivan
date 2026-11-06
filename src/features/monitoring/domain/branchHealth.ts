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
    !states.includes(row.state) ||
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
    !optionalText(row.commitUrl) ||
    ["recoveryPending", "detached"].some(
      (key) => row[key] !== undefined && typeof row[key] !== "boolean",
    ) ||
    !(row.revision === null || revision(row.revision))
  )
    return false;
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
    !nullableText(repo.error) ||
    !optionalText(repo.discoveredAt)
  )
    return false;
  seen.add(repo.repository);
  const repository = repo.repository;
  return Object.entries(repo.branches).every(([name, row]) => validBranch(name, row, repository));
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
    value.schemaVersion !== 1 ||
    value.workspace !== snapshot?.workspaceRoot ||
    typeof value.checkedAt !== "string" ||
    !nullableText(value.error) ||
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
    ["enrolledRepositories", "branches", "attention", "pending", "unavailable"].some(
      (key) => !Number.isSafeInteger(summary[key]) || Number(summary[key]) < 0,
    )
  )
    return null;
  const seen = new Set<string>();
  if (
    !value.repositories.every((repo) => validRepository(repo, seen)) ||
    !value.tasks.every(validTask)
  )
    return null;
  return value as unknown as BranchHealthSnapshot;
}

export function branchStateLabel(row: ProtectedBranchCi, observationUnavailable = false): string {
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
