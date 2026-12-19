interface PiAnswerSummary {
  firstMsSum: number;
  firstMeasuredCount: number;
}

interface PiCallSummary {
  answer?: PiAnswerSummary;
  calls: number;
  retries: number;
  completed: number;
  failures: number;
  cancelled: number;
  interrupted: number;
  incomplete: number;
  pending: number;
  firstMsSum: number;
  firstMeasuredCount: number;
  durationMsSum: number;
  durationMeasuredCount: number;
}

export interface PiCallStatistics {
  summary: PiCallSummary;
  persistence: "ephemeral" | "loading" | "saved" | "unavailable";
  restored: boolean;
  sessionPath: string | null;
}

export interface PiResponseMeasurement {
  modelOutput?: { subtype: "text" | "arguments" | "thinking" | null };
  generation?: number;
  sequence: number;
  attempt: number;
  phase: "idle" | "waiting" | "streaming" | "tools" | "retrying" | "compacting" | "unavailable";
  elapsedMs: number;
  outputElapsedMs?: number;
  outputActive?: boolean;
  firstMs: number | null;
  retryAttempt: number | null;
  retryDelayMs: number | null;
  rateLimited: boolean;
  callStatistics?: PiCallStatistics;
}

export interface PiResponseObservation {
  measurement: PiResponseMeasurement;
  receivedAt: number;
}

const nonnegative = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= Number.MAX_SAFE_INTEGER;
const optionalNumber = (value: unknown) => value === null || nonnegative(value);
const count = (value: number) => Number.isSafeInteger(value) && value >= 0;

function validCallStatistics(value: PiCallStatistics): boolean {
  const s = value?.summary;
  if (
    !s ||
    !["ephemeral", "loading", "saved", "unavailable"].includes(value.persistence) ||
    typeof value.restored !== "boolean" ||
    !(
      value.sessionPath === null ||
      (typeof value.sessionPath === "string" &&
        value.sessionPath.startsWith("/") &&
        value.sessionPath.length <= 4096)
    )
  )
    return false;
  const counts = [
    s.calls,
    s.retries,
    s.completed,
    s.failures,
    s.cancelled,
    s.interrupted,
    s.incomplete,
    s.pending,
    s.firstMeasuredCount,
    s.durationMeasuredCount,
  ];
  return (
    counts.every(count) &&
    s.pending <= 1 &&
    s.completed + s.failures + s.cancelled + s.interrupted + s.incomplete + s.pending === s.calls &&
    s.durationMeasuredCount <= s.calls - s.pending &&
    s.firstMeasuredCount <= s.durationMeasuredCount &&
    [s.firstMsSum, s.durationMsSum].every(nonnegative) &&
    s.firstMsSum <= s.durationMsSum &&
    (s.firstMeasuredCount > 0 || s.firstMsSum === 0) &&
    (s.durationMeasuredCount > 0 || s.durationMsSum === 0) &&
    (s.answer === undefined ||
      (s.answer &&
        nonnegative(s.answer.firstMsSum) &&
        count(s.answer.firstMeasuredCount) &&
        s.answer.firstMeasuredCount <= s.durationMeasuredCount &&
        s.answer.firstMsSum <= s.durationMsSum &&
        (s.answer.firstMeasuredCount > 0 || s.answer.firstMsSum === 0)))
  );
}

function validModelOutput(m: PiResponseMeasurement): boolean {
  const output = m.modelOutput;
  return (
    output === undefined ||
    Boolean(
      output &&
      m.generation &&
      [null, "text", "arguments", "thinking"].includes(output.subtype) &&
      (m.phase === "streaming" || output.subtype === null),
    )
  );
}

export function validResponseMeasurement(value: PiResponseMeasurement): boolean {
  return Boolean(
    value &&
    (value.generation === undefined ||
      (Number.isSafeInteger(value.generation) && value.generation > 0)) &&
    Number.isSafeInteger(value.sequence) &&
    value.sequence > 0 &&
    count(value.attempt) &&
    ["idle", "waiting", "streaming", "tools", "retrying", "compacting", "unavailable"].includes(
      value.phase,
    ) &&
    validModelOutput(value) &&
    nonnegative(value.elapsedMs) &&
    (value.outputElapsedMs === undefined ||
      (nonnegative(value.outputElapsedMs) &&
        value.outputElapsedMs <= value.elapsedMs &&
        typeof value.outputActive === "boolean")) &&
    optionalNumber(value.firstMs) &&
    (value.firstMs === null || value.firstMs <= value.elapsedMs) &&
    optionalNumber(value.retryAttempt) &&
    optionalNumber(value.retryDelayMs) &&
    typeof value.rateLimited === "boolean" &&
    (value.callStatistics === undefined || validCallStatistics(value.callStatistics)),
  );
}

export function responseFirstMs(measurement: PiResponseMeasurement): number | null {
  return measurement.modelOutput || measurement.outputElapsedMs !== undefined
    ? measurement.firstMs
    : null;
}

export function responseMeasurementLabels(observation: PiResponseObservation, now: number) {
  const m = observation.measurement;
  const age = now - observation.receivedAt;
  const clockValid = age >= 0 && age <= 60_000;
  const elapsed = m.elapsedMs + (clockValid ? age : 0);
  const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
  const labels: Array<{ text: string; title: string; detail: string }> = [];
  if (m.phase === "waiting" || m.phase === "streaming") {
    const first = responseFirstMs(m);
    labels.push({
      text:
        first === null ? `Wait ${clockValid ? seconds(elapsed) : "—"}` : `First ${seconds(first)}`,
      title: "Observed wait through thinking to first text or tool arguments.",
      detail:
        "Native-observed time from turn_start to first nonempty text/tool-argument output, including thinking and request preparation; not provider-only latency. Older any-output measurements are unavailable.",
    });
  } else if (m.phase === "compacting" || m.phase === "retrying") {
    const text =
      m.phase === "compacting"
        ? "Compacting"
        : `Retrying${m.retryAttempt === null ? "" : ` #${m.retryAttempt}`}${m.retryDelayMs === null ? "" : ` · ${seconds(m.retryDelayMs)}`}${m.rateLimited ? " · Rate limited" : ""}`;
    labels.push({
      text,
      title: "Response timing pauses during retry or compaction.",
      detail: "Retry backoff and compaction do not count as model output time.",
    });
  }
  return labels;
}
