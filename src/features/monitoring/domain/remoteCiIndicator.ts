import type { RemoteCiMonitorSnapshot } from "../../../shared/monitoring";

type RemoteCiIndicatorTone = "success" | "pending" | "danger" | "warning" | "unknown";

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

type RawItemState = "pending" | "mergePending" | "failed" | "unavailable";

type RemoteCiRawItem = {
  path?: unknown;
  active?: unknown;
  mergePending?: unknown;
  failed?: unknown;
  unavailable?: unknown;
};

function toneFor(
  snapshot: RemoteCiMonitorSnapshot | null,
  error: string | null,
): RemoteCiIndicatorTone {
  if (snapshot?.failed && snapshot.failed > 0) return "danger";
  if ((snapshot?.unavailable && snapshot.unavailable > 0) || error) return "warning";
  if (!snapshot) return "unknown";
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
  if (snapshot?.unavailable && snapshot.unavailable > 0)
    return `${REMOTE_CI_LABEL_PREFIX} — ${snapshot.unavailable}`;
  if (error) return `${REMOTE_CI_LABEL_PREFIX} —`;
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

function itemStateCount(item: RemoteCiRawItem, state: RawItemState): number {
  if (state === "pending") return numericCount(item.active);
  if (state === "mergePending") return numericCount(item.mergePending);
  if (state === "failed") return numericCount(item.failed);
  return numericCount(item.unavailable);
}

function taskRowsForState(items: RemoteCiRawItem[], state: RawItemState): string[] {
  return items
    .map((item) => ({
      label: remoteCiTaskLabelFromPath(item.path),
      count: itemStateCount(item, state),
    }))
    .filter((item) => item.count > 0)
    .map((item) => `- ${item.label}${item.count > 1 ? ` (${item.count})` : ""}`);
}

function cappedTaskSection(title: string, rows: string[], remainingBudget: number): string[] {
  if (rows.length === 0 || remainingBudget <= 0) return [];
  const visible = rows.slice(0, remainingBudget);
  const omitted = rows.length - visible.length;
  return [title, ...visible, omitted > 0 ? `…and ${omitted} more` : null].filter(
    (line): line is string => Boolean(line),
  );
}

function remoteCiTaskTooltipLines(raw: unknown, limit = TOOLTIP_TASK_LIMIT): string[] {
  const items = rawItems(raw);
  if (items.length === 0 || limit <= 0) return [];

  const pending = taskRowsForState(items, "pending");
  const mergePending = taskRowsForState(items, "mergePending");
  const failed = taskRowsForState(items, "failed");
  const unavailable = taskRowsForState(items, "unavailable");
  const sections: string[] = [];
  let remaining = limit;

  for (const [title, rows] of [
    ["Runner-owned merge pending tasks:", mergePending],
    ["Pending remote CI tasks:", pending],
    ["Failed remote CI tasks:", failed],
    ["Unavailable remote CI tasks:", unavailable],
  ] as const) {
    const section = cappedTaskSection(title, rows, remaining);
    sections.push(...section);
    remaining -= rows.length > 0 ? section.filter((line) => line.startsWith("- ")).length : 0;
    if (
      remaining <= 0 &&
      (mergePending.length > 0 || failed.length > 0 || unavailable.length > 0 || pending.length > 0)
    )
      break;
  }

  const totalRows = mergePending.length + pending.length + failed.length + unavailable.length;
  const shownRows = sections.filter((line) => line.startsWith("- ")).length;
  if (totalRows > shownRows && !sections.some((line) => line.startsWith("…and "))) {
    sections.push(`…and ${totalRows - shownRows} more`);
  }
  return sections;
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
  const visible = Boolean((snapshot?.failed ?? 0) > 0 || (snapshot?.unavailable ?? 0) > 0 || error);
  const tone = toneFor(snapshot, error);
  const label = statusLabelFor(snapshot, inFlight, error);
  const tooltip = [
    summary,
    snapshot?.mergePending ? `Runner merge pending: ${snapshot.mergePending}` : null,
    snapshot ? `Changed task files: ${snapshot.changedTasks}` : null,
    ...remoteCiTaskTooltipLines(snapshot?.raw),
    snapshot ? `Checked: ${snapshot.checkedAt}` : null,
    error ? `Error: ${error}` : null,
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");

  return {
    visible,
    tone,
    label,
    summary,
    tooltip,
    ariaLabel: `Remote CI hygiene. ${summary}${error ? `. Error: ${error}` : ""}`,
  };
}
