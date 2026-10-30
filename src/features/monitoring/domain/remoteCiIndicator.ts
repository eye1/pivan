import type { RemoteCiMonitorSnapshot } from "../../../shared/monitoring";

type RemoteCiIndicatorTone = "success" | "pending" | "danger" | "unknown";

export type RemoteCiIndicatorView = {
  visible: boolean;
  tone: RemoteCiIndicatorTone;
  label: string;
  summary: string;
  tooltip: string;
  ariaLabel: string;
};

const REMOTE_CI_LABEL_PREFIX = "☁ CI";
const TOOLTIP_TASK_LIMIT = 5;

type Diagnostic = {
  requestId: string;
  category: "executable-failure" | "historical-cancellation" | "unknown";
  reason?: string;
  runUrl?: string;
};
type FailedTask = {
  path: string;
  requests: number;
  diagnostics: Diagnostic[];
  classified: boolean;
};
type FailedTaskDetails = { count: number | null; rows: FailedTask[] };

function toneFor(
  snapshot: RemoteCiMonitorSnapshot | null,
  error: string | null,
): RemoteCiIndicatorTone {
  if ((snapshot?.failed ?? 0) > 0 || error) return "danger";
  if (!snapshot || snapshot.unavailable > 0) return "unknown";
  if (snapshot.mergePending > 0) return "pending";
  if (snapshot.active > 0) return "pending";
  return "success";
}

function statusLabelFor(
  snapshot: RemoteCiMonitorSnapshot | null,
  inFlight: boolean,
  error: string | null,
  taskCount: number | null,
): string {
  if (snapshot?.failed && snapshot.failed > 0)
    return `${REMOTE_CI_LABEL_PREFIX} !${taskCount === null ? "" : ` ${taskCount}`}`;
  if (error) return `${REMOTE_CI_LABEL_PREFIX} !`;
  if (snapshot?.unavailable && snapshot.unavailable > 0)
    return `${REMOTE_CI_LABEL_PREFIX} — ${snapshot.unavailable}`;
  if (inFlight && !snapshot) return `${REMOTE_CI_LABEL_PREFIX} …`;
  if (!snapshot) return `${REMOTE_CI_LABEL_PREFIX} ?`;
  if (snapshot.mergePending > 0) return `Runner merge … ${snapshot.mergePending}`;
  if (snapshot.active > 0) return `${REMOTE_CI_LABEL_PREFIX} … ${snapshot.active}`;
  return `${REMOTE_CI_LABEL_PREFIX} ✓`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function taskIdentity(pathValue: unknown): string | null {
  if (typeof pathValue !== "string") return null;
  const path = pathValue
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, "/")
    .replace(/\/$/, "");
  const taskDir = path.endsWith("/kanban.json") ? path.slice(0, -"/kanban.json".length) : path;
  const segments = taskDir.split("/").filter(Boolean);
  // No filesystem canonicalization or label-based identity inference at this boundary.
  if (segments.length < 2 || segments.some((segment) => segment === "." || segment === ".."))
    return null;
  return taskDir;
}

function diagnosticsFor(
  value: unknown,
  count: number,
): { entries: Diagnostic[]; complete: boolean } {
  if (!Array.isArray(value)) return { entries: [], complete: false };
  let complete = value.length === count;
  const seen = new Set<string>();
  const result: Diagnostic[] = [];
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      typeof entry.requestId !== "string" ||
      !entry.requestId.trim() ||
      seen.has(entry.requestId) ||
      !["executable-failure", "historical-cancellation", "unknown"].includes(String(entry.category))
    ) {
      complete = false;
      continue;
    }
    seen.add(entry.requestId);
    result.push({
      requestId: entry.requestId,
      category: entry.category as Diagnostic["category"],
      reason:
        typeof entry.reason === "string"
          ? entry.reason.replace(/\s+/g, " ").slice(0, 160)
          : undefined,
      runUrl:
        typeof entry.runUrl === "string" &&
        /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/actions\/runs\/\d+$/.test(entry.runUrl)
          ? entry.runUrl
          : undefined,
    });
  }
  return { entries: result, complete };
}

function failedTaskDetails(raw: unknown, failed: number): FailedTaskDetails {
  if (failed <= 0 || !isRecord(raw) || !Array.isArray(raw.items)) return { count: null, rows: [] };

  const tasks = new Map<string, FailedTask>();
  let requests = 0;
  let complete = true;
  for (const item of raw.items) {
    if (!isRecord(item)) {
      complete = false;
      continue;
    }
    // Routine rows may omit failed; explicit malformed counts cannot prove completeness.
    const count = item.failed === undefined ? 0 : item.failed;
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
      complete = false;
      continue;
    }
    requests += count;
    if (count === 0) continue;
    const path = taskIdentity(item.path);
    if (!path) {
      complete = false;
      continue;
    }
    const diagnostics = diagnosticsFor(item.requestDiagnostics, count);
    const task = tasks.get(path);
    if (task) {
      task.requests += count;
      task.diagnostics.push(...diagnostics.entries);
      task.classified &&= diagnostics.complete;
      if (
        new Set(task.diagnostics.map((entry) => entry.requestId)).size !== task.diagnostics.length
      )
        task.classified = false;
    } else
      tasks.set(path, {
        path,
        requests: count,
        diagnostics: diagnostics.entries,
        classified: diagnostics.complete,
      });
  }
  // Native failed remains request-level authority; partial or contradictory detail is not a total.
  const count = complete && requests === failed && tasks.size > 0 ? tasks.size : null;
  return { count, rows: [...tasks.values()] };
}

function remoteCiTaskLabelFromPath(taskDir: string): string {
  const epicTaskMatch = taskDir.match(/\/(E\d{4})-[^/]+\/(T(?!0000)[0-9]{4})-([^/]+)$/);
  if (epicTaskMatch) return `${epicTaskMatch[1]}/${epicTaskMatch[2]} ${epicTaskMatch[3]}`;

  const taskMatch = taskDir.match(/\/(T(?!0000)[0-9]{4})-([^/]+)$/);
  if (taskMatch) return `${taskMatch[1]} ${taskMatch[2]}`;

  const segments = taskDir.split("/").filter(Boolean);
  return segments.slice(-3).join("/") || "unknown task";
}

function classification(task: FailedTask): string {
  // Partial diagnostics may retain a known real failure, but cannot claim exact category totals.
  const failures = task.diagnostics.filter(
    (entry) => entry.category === "executable-failure",
  ).length;
  const cancellations = task.diagnostics.filter(
    (entry) => entry.category === "historical-cancellation",
  ).length;
  if (!task.classified)
    return failures
      ? "executable failure observed; classification incomplete"
      : "classification unavailable";
  const unknown = task.requests - failures - cancellations;
  return [
    failures ? `${failures} executable failure${failures === 1 ? "" : "s"}` : null,
    cancellations
      ? `${cancellations} historical cancellation${cancellations === 1 ? "" : "s"}; reconciliation unresolved`
      : null,
    unknown ? `${unknown} unclassified; proof unavailable` : null,
  ]
    .filter(Boolean)
    .join("; ");
}

function remoteCiTaskTooltipLines(details: FailedTaskDetails): string[] {
  // Actual executable failures lead; stable order within each priority retains task identity.
  const tasks = [...details.rows].sort(
    (a, b) =>
      Number(b.diagnostics.some((entry) => entry.category === "executable-failure")) -
      Number(a.diagnostics.some((entry) => entry.category === "executable-failure")),
  );
  const rows = tasks.map((task) => {
    const context =
      task.diagnostics.find((entry) => entry.category === "executable-failure") ??
      task.diagnostics.find((entry) => entry.reason || entry.runUrl);
    return `- ${remoteCiTaskLabelFromPath(task.path)}${task.requests > 1 ? ` (${task.requests} failed requests)` : ""} — ${classification(task)}${context?.reason ? `. ${context.reason}` : ""}${context?.runUrl ? ` ${context.runUrl}` : ""}`;
  });
  if (rows.length === 0) return [];

  const omitted = rows.length - TOOLTIP_TASK_LIMIT;
  return [
    "Unresolved remote CI tasks:",
    ...rows.slice(0, TOOLTIP_TASK_LIMIT),
    ...(omitted > 0 ? [`…and ${omitted} more unresolved task${omitted === 1 ? "" : "s"}`] : []),
  ];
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
  const summary = snapshot?.summary ?? "Remote CI hygiene has not checked this workspace yet.";
  const error = lastError ?? snapshot?.error ?? null;
  const visible = Boolean((snapshot?.failed ?? 0) > 0 || error);
  const tone = toneFor(snapshot, error);
  const failed = snapshot?.failed ?? 0;
  const tasks = failedTaskDetails(snapshot?.raw, failed);
  const label = statusLabelFor(snapshot, inFlight, error, tasks.count);
  const headline =
    failed > 0
      ? tasks.count === null
        ? "Remote CI: unresolved CI alarms (task count unavailable)"
        : `Remote CI: ${tasks.count} task${tasks.count === 1 ? "" : "s"} with unresolved CI alarms`
      : error
        ? "Remote CI monitoring error"
        : summary;
  const tooltip = [
    headline,
    error ? `Error: ${error}` : null,
    failed > 0
      ? `Failed requests: ${failed} (retained adverse obligations, not necessarily current failing jobs)`
      : null,
    ...remoteCiTaskTooltipLines(tasks),
    snapshot ? `Checked: ${snapshot.checkedAt}` : null,
    // Active counts all retained unresolved requests, including failures; it is not queued work.
    snapshot?.active
      ? `Monitoring: ${snapshot.active} unresolved request${snapshot.active === 1 ? "" : "s"}${failed > 0 ? " (includes failed requests)" : ""}`
      : null,
    snapshot?.mergePending ? `Runner merge pending: ${snapshot.mergePending}` : null,
    snapshot?.unavailable
      ? `Unavailable requests: ${snapshot.unavailable}${failed > 0 ? " (may overlap retained alarms)" : ""}`
      : null,
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");

  return {
    visible,
    tone,
    label,
    summary,
    tooltip,
    ariaLabel: `Remote CI hygiene. ${tooltip}`,
  };
}
