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

type RemoteCiRawItem = {
  path?: unknown;
  failed?: unknown;
};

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
): string {
  if (snapshot?.failed && snapshot.failed > 0)
    return `${REMOTE_CI_LABEL_PREFIX} ! ${snapshot.failed}`;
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

function numericCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function rawItems(raw: unknown): RemoteCiRawItem[] {
  if (!isRecord(raw) || !Array.isArray(raw.items)) return [];
  return raw.items.filter(isRecord);
}

function remoteCiTaskLabelFromPath(pathValue: unknown): string {
  if (typeof pathValue !== "string") return "unknown task";
  const path = pathValue.trim().replace(/\\/g, "/");
  if (!path) return "unknown task";

  const taskDir = path.endsWith("/kanban.json") ? path.slice(0, -"/kanban.json".length) : path;
  const epicTaskMatch = taskDir.match(/\/(E\d{4})-[^/]+\/(T(?!0000)[0-9]{4})-([^/]+)$/);
  if (epicTaskMatch) return `${epicTaskMatch[1]}/${epicTaskMatch[2]} ${epicTaskMatch[3]}`;

  const taskMatch = taskDir.match(/\/(T(?!0000)[0-9]{4})-([^/]+)$/);
  if (taskMatch) return `${taskMatch[1]} ${taskMatch[2]}`;

  const segments = taskDir.split("/").filter(Boolean);
  return segments.slice(-3).join("/") || "unknown task";
}

function remoteCiTaskTooltipLines(raw: unknown): string[] {
  const rows = rawItems(raw)
    .map((item) => ({
      label: remoteCiTaskLabelFromPath(item.path),
      count: numericCount(item.failed),
    }))
    .filter((item) => item.count > 0)
    .map((item) => `- ${item.label}${item.count > 1 ? ` (${item.count})` : ""}`);
  if (rows.length === 0) return [];

  const omitted = rows.length - TOOLTIP_TASK_LIMIT;
  return [
    "Failed remote CI tasks:",
    ...rows.slice(0, TOOLTIP_TASK_LIMIT),
    ...(omitted > 0 ? [`…and ${omitted} more failed tasks`] : []),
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
  const label = statusLabelFor(snapshot, inFlight, error);
  const failed = snapshot?.failed ?? 0;
  const headline =
    failed > 0
      ? `Remote CI: ${failed} failed request${failed === 1 ? "" : "s"}`
      : error
        ? "Remote CI monitoring error"
        : summary;
  const tooltip = [
    headline,
    error ? `Error: ${error}` : null,
    ...remoteCiTaskTooltipLines(snapshot?.raw),
    snapshot ? `Checked: ${snapshot.checkedAt}` : null,
    // Active counts all retained unresolved requests, including failures; it is not queued work.
    snapshot?.active
      ? `Monitoring: ${snapshot.active} unresolved request${snapshot.active === 1 ? "" : "s"}${failed > 0 ? " (includes failed requests)" : ""}`
      : null,
    snapshot?.mergePending ? `Runner merge pending: ${snapshot.mergePending}` : null,
    snapshot?.unavailable ? `Unavailable requests: ${snapshot.unavailable}` : null,
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");

  return {
    visible,
    tone,
    label,
    summary,
    tooltip,
    ariaLabel: `Remote CI hygiene. ${headline}${error ? `. Error: ${error}` : ""}`,
  };
}
