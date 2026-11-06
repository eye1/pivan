import type { RemoteCiMonitorSnapshot } from "../../../shared/monitoring";
import {
  branchHealth,
  branchDisplayName,
  branchStateLabel,
  branchCiLink,
  currentRepositoryContexts,
  monitoredRepository,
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

/** Product copy, never exception/configuration/provenance text. Original facts remain stored. */
export function protectedCoverageCause(error: string): string {
  if (/budget|deferred|continuing|capped/i.test(error)) return "More protected CI checks remain";
  if (/403|permission|access/i.test(error)) return "Protected CI access unavailable";
  if (/404|repository.*unavailable/i.test(error)) return "Repository unavailable";
  if (/protection|discovery|rules/i.test(error)) return "Protected branch discovery incomplete";
  return "Protected CI verification incomplete";
}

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
      ? "Incompatible protected CI observation"
      : null);
  const active =
    health?.repositories.filter(
      (repo) => repo.eligibility.state === "active" && monitoredRepository(repo),
    ) ?? [];
  const branches = active.flatMap(currentRepositoryContexts);
  const attention = branches.filter(
    (row) => row.state === "failed" || Object.keys(row.failures).length,
  ).length;
  const unavailable =
    Number(Boolean(health?.selectionIncomplete)) +
    branches.filter((row) => row.state === "unavailable" || row.error).length +
    active.filter((repo) => repo.error || repo.eventError).length +
    (health?.repositories.filter((repo) => repo.eligibility.state === "unknown").length ?? 0);
  const pending = branches.filter((row) => row.state === "pending").length;
  const passed = branches.some((row) => row.state === "passed");
  const summary = attention
    ? `${attention} protected CI context${attention === 1 ? " needs" : "s need"} attention${unavailable || error ? " · coverage incomplete" : ""}`
    : error || unavailable
      ? passed
        ? "Protected CI partially checked"
        : "Protected CI unavailable"
      : !health
        ? inFlight
          ? "Checking protected CI"
          : "Remote CI not checked yet"
        : pending
          ? "Protected CI pending"
          : branches.length
            ? "Protected CI passed"
            : active.length
              ? "No protected branches observed"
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
  const priority = [...branches].sort(
    (a, b) =>
      Number(Boolean(Object.keys(b.failures).length || b.state === "failed")) -
      Number(Boolean(Object.keys(a.failures).length || a.state === "failed")),
  );
  const issues = priority
    .filter((row) => row.state !== "passed" || Object.keys(row.failures).length)
    .map((row) => {
      const link = [...Object.values(row.failures), ...Object.values(row.outcomes ?? {})]
        .map((item) => branchCiLink(item.url))
        .find(Boolean);
      return `${row.repository} · ${branchDisplayName(row)} · ${branchStateLabel(row, Boolean(error))}${row.error ? ` · ${protectedCoverageCause(row.error)}` : ""}${link ? ` · ${link}` : ""}${row.checkedAt ? ` · Last checked: ${row.checkedAt}` : ""}`;
    });
  for (const repo of active) {
    if (repo.error || repo.eventError)
      issues.push(
        `${repo.repository} · ${protectedCoverageCause(repo.error || repo.eventError || "")}`,
      );
  }
  const unknown =
    health?.repositories.filter((repo) => repo.eligibility.state === "unknown").length ?? 0;
  if (health?.selectionIncomplete) issues.push("Repository selection is still being checked");
  if (unknown) issues.push(`${unknown} repositories awaiting eligibility verification`);
  if (error) issues.unshift(protectedCoverageCause(error));
  const tooltip = [
    summary,
    ...issues.slice(0, 3),
    issues.length > 3 ? `${issues.length - 3} more protected CI issues in details` : null,
    health ? `Overall poll: ${health.checkedAt}` : null,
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
    ariaLabel: `Remote CI. ${summary}`,
    error,
  };
}
