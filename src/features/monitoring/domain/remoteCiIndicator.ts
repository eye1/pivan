import type {
  BranchHealthSnapshot,
  ProtectedBranchCi,
  ProtectedRepairRun,
  RemoteCiMonitorSnapshot,
  RemoteCiRunDecision,
} from "../../../shared/monitoring";
import {
  branchHealth,
  branchCiLink,
  currentRepositoryContexts,
  monitoredRepository,
} from "./branchHealth";

type CurrentCiRow = {
  repository: string;
  branch: string | null;
  result: string;
  severity: number;
  checkedAt: string | null;
  runLinks: Array<{
    label: string;
    url: string;
    verdict: Outcome["state"];
    repair?: ProtectedRepairRun;
    /** Why this run attempt needs no repair. */
    declined?: string;
  }>;
};

export type RemoteCiIndicatorView = {
  visible: boolean;
  timeDependent: boolean;
  tone: "success" | "pending" | "danger" | "unknown";
  label: string;
  summary: string;
  tooltip: string;
  ariaLabel: string;
  error: string | null;
  rows: CurrentCiRow[];
};

const compareName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const TERMINAL_REFERENCE_STATES = ["✅ Done", "❌ Cancelled"];

type ReportTime = { now: number; parse: (value: string) => number };

function checkedInstant(value: string | undefined, time: ReportTime): number | null {
  const date = value?.match(
    /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/,
  );
  if (!date || !value) return null;
  const [year, month, day] = date.slice(1).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1]) return null;
  const instant = time.parse(value);
  return Number.isFinite(instant) && instant <= time.now ? instant : null;
}

function knownRelevant(repo: BranchHealthSnapshot["repositories"][number], time: ReportTime) {
  if (repo.eligibility.state === "active") return true;
  return (
    repo.eligibility.state === "unknown" &&
    repo.eligibility.references.some((ref) => {
      if (["🟡 Not started", "🟡 In progress", "🔴 Blocked", "🔵 Proposed"].includes(ref.status))
        return true;
      const closed = checkedInstant(ref.closedAt ?? undefined, time);
      return (
        TERMINAL_REFERENCE_STATES.includes(ref.status) &&
        closed !== null &&
        time.now - closed < 72 * 3600_000
      );
    })
  );
}

type Outcome = NonNullable<ProtectedBranchCi["outcomes"]>[string];

function reportLinks(
  repository: string,
  observations: ProtectedBranchCi[],
  repositoryId?: number | null,
  aliases: string[] = [],
) {
  const links = observations.flatMap((row) => {
    const evidence = [...Object.values(row.failures), ...Object.values(row.outcomes ?? {})];
    const parentUrl = (outcome: Outcome, identity: string) =>
      outcome.runId
        ? `https://github.com/${identity.toLowerCase()}/actions/runs/${outcome.runId}`
        : null;
    return evidence.flatMap((outcome) => {
      const url = branchCiLink(outcome.url);
      if (!url) return [];
      const destination = url.toLowerCase();
      const sourceName = [repository, ...aliases].find((name) =>
        destination.startsWith(`https://github.com/${name.toLowerCase()}/`),
      );
      if (!sourceName) return [];
      const parent = parentUrl(outcome, sourceName);
      if (parent && destination !== parent && !destination.startsWith(`${parent}/job/`)) return [];
      if (
        outcome.scope.startsWith("required:") &&
        outcome.state === "passed" &&
        parent &&
        outcome.attempt &&
        destination.startsWith(`${parent}/job/`) &&
        evidence.some(
          (candidate) =>
            candidate.scope.startsWith("workflow:") &&
            candidate.state === "passed" &&
            candidate.runId === outcome.runId &&
            candidate.attempt === outcome.attempt &&
            candidate.revision === outcome.revision &&
            candidate.url?.toLowerCase() === parent,
        )
      )
        return [];
      const name =
        outcome.name?.trim() ||
        (outcome.scope.startsWith("workflow:")
          ? "Workflow run"
          : outcome.scope.startsWith("required:")
            ? "Required check"
            : "CI report");
      const event = row.context?.event ?? "push";
      const identity = JSON.stringify([
        row.context?.ref ?? row.branch,
        outcome.scope,
        outcome.revision,
        outcome.runId,
        outcome.attempt,
        outcome.state,
        url,
      ]);
      const workflow = evidence.find(
        (candidate) =>
          /^workflow:[1-9][0-9]*$/.test(candidate.scope) &&
          candidate.runId === outcome.runId &&
          candidate.attempt === outcome.attempt &&
          candidate.revision === outcome.revision &&
          candidate.path &&
          candidate.name,
      );
      const repair: ProtectedRepairRun | undefined =
        outcome.state === "failed" &&
        repositoryId &&
        outcome.runId &&
        outcome.attempt &&
        workflow &&
        !row.detached &&
        row.context?.pr == null
          ? {
              scope: "protected-run-v2",
              repository,
              repositoryId,
              runId: outcome.runId,
              attempt: outcome.attempt,
              headSha: outcome.revision,
              branch: row.context?.ref ?? row.branch,
              event,
              workflowId: Number(workflow.scope.slice("workflow:".length)),
              workflowPath: workflow.path!,
              workflowName: workflow.name!,
            }
          : undefined;
      return [{ name, url, event, outcome, identity, repair }];
    });
  });
  links.sort(
    (a, b) =>
      Number(Boolean(a.outcome.name?.trim())) - Number(Boolean(b.outcome.name?.trim())) ||
      compareName(a.name, b.name) ||
      compareName(a.identity, b.identity),
  );
  const unique = [...new Map(links.map((link) => [link.identity, link])).values()];
  return unique
    .map((link) => {
      const peers = unique.filter((other) => other.name === link.name);
      const details: string[] = [];
      if (
        peers.some(
          (other) =>
            other.outcome.scope !== link.outcome.scope && other.outcome.path === link.outcome.path,
        )
      )
        details.push(link.outcome.scope);
      if (peers.some((other) => other.outcome.attempt !== link.outcome.attempt))
        details.push(link.outcome.attempt ? `Attempt ${link.outcome.attempt}` : "Attempt unknown");
      if (peers.some((other) => other.outcome.path !== link.outcome.path))
        details.push(link.outcome.path?.split("/").pop() || "Workflow path unknown");
      const verdict = link.outcome.state;
      const verdictLabel = {
        failed: "Failed",
        passed: "Passed",
        pending: "Pending",
        unavailable: "Unavailable",
      }[verdict];
      return {
        ...link,
        verdict,
        label: `${[link.name, ...details].join(" · ")} — ${verdictLabel}`,
      };
    })
    .sort(
      (a, b) =>
        Number(b.verdict === "failed") - Number(a.verdict === "failed") ||
        compareName(a.name, b.name) ||
        compareName(a.identity, b.identity),
    )
    .map(({ label, url, verdict, repair }) => ({ label, url, verdict, repair }));
}

function reportRow(
  repository: string,
  branch: string | null,
  observations: ProtectedBranchCi[],
  unavailable: boolean,
  time: ReportTime,
  repositoryId?: number | null,
  aliases: string[] = [],
): CurrentCiRow {
  const failed = observations.some(
    (row) => row.state === "failed" || Object.keys(row.failures).length > 0,
  );
  const missing =
    unavailable ||
    !observations.length ||
    observations.some((row) => row.state === "unavailable" || row.error);
  const pending = observations.some((row) => row.state === "pending");
  const result =
    [failed ? "Failed" : null, missing ? "Unavailable" : null, pending ? "Pending" : null]
      .filter(Boolean)
      .join(" · ") || "Passed";
  const times = observations.map((row) => ({
    value: row.checkedAt,
    instant: checkedInstant(row.checkedAt, time),
  }));
  const checkedAt =
    times.length && times.every((time) => time.instant !== null)
      ? [...times].sort((a, b) => a.instant! - b.instant! || compareName(a.value!, b.value!))[0]
          .value!
      : null;
  const runLinks = reportLinks(repository, observations, repositoryId, aliases);
  return {
    repository,
    branch,
    result,
    severity: failed ? 0 : missing ? 1 : pending ? 2 : 3,
    checkedAt,
    runLinks,
  };
}

const reportLinkText = (link: CurrentCiRow["runLinks"][number]) =>
  `${link.label}: ${link.url}${link.declined ? ` · No repair needed: ${link.declined}` : ""}`;

function attachDecisions(rows: CurrentCiRow[], decisions: RemoteCiRunDecision[]) {
  for (const link of rows.flatMap((row) => row.runLinks)) {
    const run = link.repair;
    const decision =
      run &&
      decisions.find(
        (item) =>
          item.repository === run.repository &&
          item.runId === run.runId &&
          item.attempt === run.attempt,
      );
    if (decision) link.declined = decision.reason;
  }
}

export function describeRemoteCiIndicator({
  snapshot,
  inFlight,
  lastError,
  time,
  decisions = [],
}: {
  snapshot: RemoteCiMonitorSnapshot | null;
  inFlight: boolean;
  lastError: string | null;
  time: ReportTime;
  decisions?: RemoteCiRunDecision[];
}): RemoteCiIndicatorView {
  const health = branchHealth(snapshot);
  const error =
    lastError ??
    snapshot?.error ??
    health?.error ??
    (snapshot && !health && (snapshot.raw !== null || snapshot.state !== "unknown")
      ? "Incompatible protected CI observation"
      : null);
  const rows: CurrentCiRow[] = [];
  let scopedError = false;
  for (const repo of health?.repositories ?? []) {
    if (!knownRelevant(repo, time) || !monitoredRepository(repo)) continue;
    const groups = new Map<string, ProtectedBranchCi[]>();
    const observations = currentRepositoryContexts(repo);
    scopedError ||= Boolean(repo.error || repo.eventError || observations.some((row) => row.error));
    for (const observation of observations) {
      const branch = observation.context?.ref ?? observation.branch;
      const group = groups.get(branch) ?? [];
      group.push(observation);
      groups.set(branch, group);
    }
    const unavailable = Boolean(
      error || repo.error || repo.eventError || repo.eligibility.state === "unknown",
    );
    if (!groups.size) rows.push(reportRow(repo.repository, null, [], true, time));
    for (const [branch, observations] of groups)
      rows.push(
        reportRow(
          repo.repository,
          branch,
          observations,
          unavailable,
          time,
          repo.providerId,
          repo.aliases,
        ),
      );
  }
  rows.sort(
    (a, b) =>
      a.severity - b.severity ||
      compareName(a.repository, b.repository) ||
      compareName(a.branch ?? "", b.branch ?? ""),
  );
  attachDecisions(rows, decisions);
  const attention = rows.filter((row) => row.severity === 0).length;
  const unavailable = Boolean(
    error ||
    health?.selectionIncomplete ||
    health?.repositories.some((repo) => repo.eligibility.state === "unknown") ||
    rows.some((row) => row.result.includes("Unavailable")),
  );
  const pending = rows.some((row) => row.result.includes("Pending"));
  const summary = attention
    ? `Protected CI failed${unavailable ? " · Unavailable" : ""}`
    : unavailable
      ? "Protected CI unavailable"
      : !health
        ? inFlight
          ? "Checking protected CI"
          : "Remote CI not checked yet"
        : pending
          ? "Protected CI pending"
          : rows.length
            ? "Protected CI passed"
            : "No current CI";
  const label = attention
    ? `☁ CI ! ${attention}`
    : unavailable
      ? "☁ CI —"
      : pending || (inFlight && !health)
        ? "☁ CI …"
        : rows.length
          ? "☁ CI ✓"
          : "☁ CI —";
  const tooltip = [
    summary,
    ...rows.map(
      (row) =>
        `${row.repository} · ${row.branch ?? "—"} · ${row.result} · Last checked: ${row.checkedAt ?? "—"} · ${row.runLinks.map(reportLinkText).join(" · ") || "—"}`,
    ),
  ].join("\n");
  return {
    visible: Boolean(attention || error || scopedError),
    timeDependent: Boolean(
      health?.repositories.some(
        (repo) =>
          repo.eligibility.state === "unknown" &&
          repo.eligibility.references.some((ref) => TERMINAL_REFERENCE_STATES.includes(ref.status)),
      ),
    ),
    tone:
      attention || error
        ? "danger"
        : unavailable || !rows.length
          ? "unknown"
          : pending
            ? "pending"
            : "success",
    label,
    summary,
    tooltip,
    ariaLabel: `Remote CI. ${summary}`,
    error,
    rows,
  };
}
