import type { RemoteCiMonitorSnapshot } from "../../../shared/monitoring";
import {
  branchHealth,
  branchStateLabel,
  branchCiLink,
  retainedBranchFailures,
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
  const branches = health?.repositories.flatMap((repo) => Object.values(repo.branches)) ?? [];
  const attention = branches.filter(
    (row) => row.state === "failed" || Object.keys(row.failures).length,
  ).length;
  const unavailable =
    branches.filter((row) => row.state === "unavailable" || row.error).length +
    (health?.repositories.filter((repo) => repo.error).length ?? 0);
  const pending = branches.filter((row) => row.state === "pending").length;
  const enrolled = health?.repositories.length ?? 0;
  const summary = attention
    ? `${attention} protected branch${attention === 1 ? " needs" : "es need"} attention`
    : error || unavailable
      ? "Protected-branch CI unavailable"
      : !health
        ? inFlight
          ? "Checking protected-branch CI"
          : "Protected-branch CI not checked yet"
        : pending
          ? "Protected-branch CI pending"
          : branches.length
            ? "Protected-branch CI passed"
            : enrolled
              ? health?.repositories.some((repo) => !repo.discoveredAt)
                ? "Waiting for protected-branch discovery"
                : "No protected branches discovered"
              : "Not monitoring any repositories";
  const label = attention
    ? `☁ CI ! ${attention}`
    : error || unavailable
      ? "☁ CI —"
      : pending || (inFlight && !health)
        ? "☁ CI …"
        : branches.length
          ? "☁ CI ✓"
          : "☁ CI —";
  const rows = branches.slice(0, 8).flatMap((row) => {
    const repoError = health?.repositories.find(
      (repo) => repo.repository === row.repository,
    )?.error;
    const outcomes = [
      ...Object.values(row.outcomes ?? {}).map((outcome) => ({ outcome, retained: false })),
      ...retainedBranchFailures(row).map((outcome) => ({ outcome, retained: true })),
    ];
    return [
      `${row.repository} · ${row.branch} · ${branchStateLabel(row, Boolean(error))} · ${row.revision?.slice(0, 12) ?? "revision unavailable"}`,
      row.checkedAt ? `Last checked: ${row.checkedAt}` : null,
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
    ...(health?.repositories
      .filter((repo) => repo.error)
      .map((repo) => `${repo.repository}: ${repo.error}`) ?? []),
    ...(health?.diagnostics?.map((item) => `Enrollment: ${item.path} · ${item.reason}`) ?? []),
    ...rows,
    branches.length > 8 ? `${branches.length - 8} more branches in details` : null,
    health ? `Observed: ${health.checkedAt}` : null,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    visible: true,
    tone:
      attention || error
        ? "danger"
        : unavailable || !branches.length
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
