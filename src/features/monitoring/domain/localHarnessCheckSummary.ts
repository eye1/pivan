import type { WorkspaceCiMonitorRecord } from "../../../shared/monitoring";

/** Display/Copy only. Classification, history and repair must keep the raw snapshot. */
export function localHarnessCheckDisplayDiagnostic(error: string | null): string {
  return (error ?? "")
    .split(/\r?\n/)
    .filter((line) => !/^\s*WARN:/.test(line) && !/^\s*warnings:\s*\d+\s*$/.test(line))
    .join("\n");
}

/** Presentation only: never use this conservative prose to classify or repair a failure. */
export function localHarnessCheckSummary(record: WorkspaceCiMonitorRecord): string {
  const diagnostic = localHarnessCheckDisplayDiagnostic(record.error);
  const lines = diagnostic.split(/\r?\n/).map((line) => line.trim());
  // Explicit diagnostic lines outrank wrapper exit messages and successful repair preambles.
  const failures = lines.filter((line) => /^ERROR:|^FAILED:|^FAILURE:/i.test(line));
  const primary = failures[0] ?? lines.find((line) => /unsafe active task lock at /i.test(line));
  const tasks = new Set(
    [...(primary ?? "").matchAll(/\b(E\d{4})(?:-[^/\s]+)?\/(T\d{4,6})(?=[-/\s.]|$)/g)].map(
      (match) => `${match[1]}/${match[2]}`,
    ),
  );
  const task = tasks.size === 1 ? `${[...tasks][0]} — ` : "";
  let reason =
    record.state === "unavailable"
      ? "Check could not complete; the cause is unavailable."
      : "Validation reported a failure; the cause is unavailable.";

  if (primary && /unsafe active task lock at /i.test(primary)) {
    const blocked = /\bstatus=(?:🔴\s*)?Blocked(?:,|$)/i.test(primary);
    const failed = /\brunState=failed(?:,|$)/.test(primary);
    const doneRunning =
      /\bstatus=(?:🟡\s*)?In progress(?:,|$)/i.test(primary) &&
      /\blane=Done(?:,|$)/i.test(primary) &&
      /\bsubstate=Complete(?:,|$)/i.test(primary) &&
      /\brunState=running(?:,|$)/i.test(primary);
    reason = doneRunning
      ? "State mismatch: Done/Complete, but task is In progress and run is marked running."
      : blocked
        ? `Task lock remains on a blocked task${failed ? " (run failed)" : ""}.`
        : failed
          ? "Task lock remains after a failed run."
          : "Task lock is not valid for the recorded task state.";
  } else if (!diagnostic.trim()) {
    reason = record.error?.trim()
      ? "No non-warning diagnostic detail captured in the Check snapshot."
      : "No diagnostic captured in the Check snapshot.";
  }

  // Count diagnostic lines, not presumed independent incidents or tasks.
  const additional =
    failures.length > 1
      ? ` ${failures.length - 1} additional failing diagnostic${failures.length > 2 ? "s" : ""}.`
      : "";
  return `${task}${reason}${additional}`;
}
