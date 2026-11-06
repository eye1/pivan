import type { RemoteCiMonitorSnapshot } from "../../../shared/monitoring";
import {
  branchHealth,
  branchStateLabel,
  branchCiLink,
  retainedBranchFailures,
  currentRepositoryContexts,
  repositoryContexts,
} from "./branchHealth";

export type RemoteCiIndicatorView = {
  visible: boolean;
  tone: "success" | "pending" | "danger" | "unknown";
  label: string;
  summary: string;
  tooltip: string;
  ariaLabel: string;
  error: string | null;
};

export function describeRemoteCiIndicator({
  snapshot,
  inFlight,
  lastError,
}: {
  snapshot: RemoteCiMonitorSnapshot | null;
  inFlight: boolean;
  lastError: string | null;
}): RemoteCiIndicatorView {
  const health = branchHealth(snapshot);
  const error =
    lastError ??
    snapshot?.error ??
    health?.error ??
    (snapshot && !health && (snapshot.raw !== null || snapshot.state !== "unknown")
      ? "Protected-branch health unavailable: incompatible observation"
      : null);
  const active = health?.repositories.filter((repo) => repo.eligibility.state === "active") ?? [];
  const branches = active.flatMap(currentRepositoryContexts);
  const retained =
    health?.repositories
      .filter((repo) => repo.eligibility.state !== "active")
      .flatMap(repositoryContexts)
      .filter((row) => Object.keys(row.failures).length) ?? [];
  const attention = branches.filter(
    (row) => row.state === "failed" || Object.keys(row.failures).length,
  ).length;
  const unavailable =
    branches.filter((row) => row.state === "unavailable" || row.error).length +
    active.filter((repo) => repo.error || repo.eventError).length +
    (health?.repositories.filter((repo) => repo.eligibility.state === "unknown").length ?? 0);
  const pending = branches.filter((row) => row.state === "pending").length;
  const enrolled = active.length;
  const configured = branches.filter((row) => row.state !== "not-configured");
  const summary = attention
    ? `${attention} CI context${attention === 1 ? " needs" : "s need"} attention`
    : error || unavailable
      ? "Remote CI unavailable"
      : !health
        ? inFlight
          ? "Checking remote CI"
          : "Remote CI not checked yet"
        : pending
          ? "Remote CI pending"
          : branches.length && !configured.length
            ? "CI not configured · N/A"
            : configured.length
              ? "Remote CI passed"
              : enrolled
                ? health?.repositories.some((repo) => !repo.discoveredAt)
                  ? "Waiting for protected-branch discovery"
                  : "No protected branches discovered"
                : retained.length
                  ? `No active monitoring · ${retained.length} retained unresolved`
                  : "Not monitoring any repositories";
  const label = attention
    ? `☁ CI ! ${attention}`
    : error || unavailable
      ? "☁ CI —"
      : pending || (inFlight && !health)
        ? "☁ CI …"
        : configured.length
          ? "☁ CI ✓"
          : "☁ CI —";
  const rows = [...branches, ...retained].slice(0, 8).flatMap((row) => {
    const repoError = health?.repositories.find(
      (repo) => repo.repository === row.repository,
    )?.error;
    const outcomes = [
      ...Object.values(row.outcomes ?? {}).map((outcome) => ({ outcome, retained: false })),
      ...retainedBranchFailures(row).map((outcome) => ({ outcome, retained: true })),
    ];
    return [
      `${retained.includes(row) ? "Retained unresolved · " : ""}${row.repository} · ${row.branch} · ${branchStateLabel(row, Boolean(error))} · ${row.revision?.slice(0, 12) ?? "revision unavailable"}`,
      row.checkedAt ? `Last checked: ${row.checkedAt}` : "Never checked",
      row.attemptedAt ? `Last attempted: ${row.attemptedAt}` : null,
      row.configuration ? `Configuration: ${row.configuration.source}` : null,
      branchCiLink(row.commitUrl) ?? null,
      row.error && row.error !== repoError ? row.error : null,
      ...outcomes
        .slice(0, 8)
        .map(
          ({ outcome, retained }) =>
            `${retained ? "Previous failure · " : ""}${outcome.name ?? outcome.scope} · ${outcome.state} · ${outcome.revision.slice(0, 12)}${branchCiLink(outcome.url) ? ` · ${outcome.url}` : ""}`,
        ),
      outcomes.length > 8 ? `${outcomes.length - 8} more observations in details` : null,
    ];
  });
  const tooltip = [
    summary,
    error ? `Error: ${error}` : null,
    ...(health?.repositories.map(
      (repo) =>
        `${repo.repository} · ${repo.eligibility.state}${repo.error ? ` · ${repo.error}` : ""}${repo.eventError ? ` · ${repo.eventError}` : ""}`,
    ) ?? []),
    retained.length
      ? `${retained.length} retained unresolved context(s); inactive monitoring is not recovery`
      : null,
    ...(health?.diagnostics?.map((item) => `Enrollment: ${item.path} · ${item.reason}`) ?? []),
    ...rows,
    branches.length > 8 ? `${branches.length - 8} more branches in details` : null,
    health ? `Overall poll: ${health.checkedAt}` : null,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    visible: true,
    tone:
      attention || error
        ? "danger"
        : unavailable || !configured.length
          ? "unknown"
          : pending
            ? "pending"
            : "success",
    label,
    summary,
    tooltip,
    ariaLabel: `Remote CI. ${tooltip}`,
    error,
  };
}
