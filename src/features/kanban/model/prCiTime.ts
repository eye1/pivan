import type { KanbanCiTime, KanbanCiTimeRun } from "../../../shared/kanban";

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim());
}

function timestamp(value: unknown): value is string {
  return text(value) && Number.isFinite(Date.parse(value));
}

function integer(value: unknown, min: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min;
}

function sha(value: unknown): value is string {
  return text(value) && /^[a-f0-9]{40}$/.test(value);
}

function timingRun(value: unknown): value is KanbanCiTimeRun {
  return (
    object(value) &&
    integer(value.runId, 1) &&
    integer(value.attempt, 1) &&
    text(value.workflow) &&
    sha(value.headSha) &&
    text(value.conclusion) &&
    timestamp(value.requestedAt) &&
    (value.completedAt === null ||
      (timestamp(value.completedAt) &&
        Date.parse(value.completedAt) >= Date.parse(value.requestedAt))) &&
    Array.isArray(value.runners) &&
    value.runners.every(
      (runner: unknown) => object(runner) && text(runner.runner) && integer(runner.seconds, 0),
    )
  );
}

export function parsePrCiTime(value: unknown): KanbanCiTime | undefined {
  if (
    !object(value) ||
    !sha(value.mergeCommit) ||
    !text(value.headRepository) ||
    !/^[A-Za-z0-9-]+\/(?!\.{1,2}$)[A-Za-z0-9_.-]+$/.test(value.headRepository) ||
    !timestamp(value.measuredAt) ||
    !Array.isArray(value.runs) ||
    !value.runs.every(timingRun)
  )
    return undefined;
  return {
    ...value,
    mergeCommit: value.mergeCommit,
    headRepository: value.headRepository,
    measuredAt: value.measuredAt,
    runs: value.runs,
  };
}

function minuteValue(seconds: number): string {
  return seconds > 0 && seconds < 6 ? "<0.1" : (seconds / 60).toFixed(1);
}

export function formatCiMinutes(seconds: number): string {
  return `${minuteValue(seconds)} min`;
}

function resultSeconds(run: KanbanCiTimeRun): number | null {
  if (!run.completedAt || (run.conclusion !== "success" && run.conclusion !== "failure"))
    return null;
  return (Date.parse(run.completedAt) - Date.parse(run.requestedAt)) / 1000;
}

export function summarizeCiTime(runs: readonly KanbanCiTimeRun[]) {
  let used: number | null = null;
  let slowest: number | null = null;
  for (const run of runs) {
    for (const runner of run.runners) used = (used ?? 0) + runner.seconds;
    const response = resultSeconds(run);
    if (response !== null) slowest = Math.max(slowest ?? 0, response);
  }
  return {
    resultMinutes: slowest === null ? null : minuteValue(slowest),
    usedMinutes: used === null ? null : minuteValue(used),
    count: runs.length,
  };
}

export function taskCiTimeParts(totals: ReturnType<typeof summarizeCiTime>, coverage?: string) {
  const { count, resultMinutes, usedMinutes } = totals;
  return [
    { text: `CI time${coverage ? ` · ${coverage}` : ""} · ` },
    ...(resultMinutes === null
      ? [{ text: "result time unavailable" }]
      : [
          {
            figure: `${resultMinutes} min`,
            text: ` ${count > 1 ? "slowest result" : "to result"}`,
          },
        ]),
    { text: " · " },
    ...(usedMinutes === null
      ? [{ text: "used time unavailable" }]
      : [{ figure: `${usedMinutes} min`, text: " used" }]),
    { text: " · " },
    { figure: String(count), text: ` ${count === 1 ? "run" : "runs"}`, keepTogether: true },
  ];
}

export function formatTaskCiTime(totals: ReturnType<typeof summarizeCiTime>, coverage?: string) {
  return taskCiTimeParts(totals, coverage)
    .map((part) => `${part.figure ?? ""}${part.text}`)
    .join("");
}

export function presentPrCiTime(record: KanbanCiTime) {
  const runs = [...record.runs].sort(
    (a, b) =>
      Date.parse(a.requestedAt) - Date.parse(b.requestedAt) ||
      a.runId - b.runId ||
      a.attempt - b.attempt,
  );
  const rows = runs.map((run) => {
    const response = resultSeconds(run);
    return {
      ...run,
      href: `https://github.com/${record.headRepository}/actions/runs/${run.runId}/attempts/${run.attempt}`,
      result: response === null ? null : `result after ${formatCiMinutes(response)}`,
    };
  });
  const totals = summarizeCiTime(runs);
  const { count, resultMinutes, usedMinutes } = totals;
  const usedSummary = usedMinutes === null ? "used time unavailable" : `${usedMinutes} min used`;
  const summary = `CI time · ${count} ${count === 1 ? "run" : "runs"} · ${usedSummary}`;
  return {
    rows,
    totals,
    summary:
      resultMinutes === null
        ? summary
        : `${summary} · ${count > 1 ? "slowest " : ""}result after ${resultMinutes} min`,
  };
}
