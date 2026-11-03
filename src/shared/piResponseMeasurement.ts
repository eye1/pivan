/** Native monotonic receipt offsets, never provider compute time or transcript timestamps. */
interface PiCallSummary {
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
  outputTokensSum: number;
  rateDurationMsSum: number;
  rateMeasuredCount: number;
}

export interface PiCallStatistics {
  summary: PiCallSummary;
  persistence: "ephemeral" | "loading" | "saved" | "unavailable";
  restored: boolean;
  sessionPath: string | null;
}

export interface PiResponseMeasurement {
  generation?: number;
  sequence: number;
  attempt: number;
  phase: "idle" | "waiting" | "streaming" | "tools" | "retrying" | "compacting" | "unavailable";
  elapsedMs: number;
  firstMs: number | null;
  lastMs: number | null;
  samples: Array<{ atMs: number; tokens: number }>;
  completed: { attempt: number; durationMs: number; outputTokens: number | null } | null;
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
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const optionalNumber = (value: unknown) => value === null || nonnegative(value);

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
    s.rateMeasuredCount,
  ];
  return (
    counts.every((n) => Number.isSafeInteger(n) && n >= 0) &&
    s.pending <= 1 &&
    s.completed + s.failures + s.cancelled + s.interrupted + s.incomplete + s.pending === s.calls &&
    s.durationMeasuredCount <= s.calls - s.pending &&
    s.firstMeasuredCount <= s.durationMeasuredCount &&
    s.rateMeasuredCount <= Math.min(s.completed, s.durationMeasuredCount) &&
    [s.firstMsSum, s.durationMsSum, s.outputTokensSum, s.rateDurationMsSum].every(
      (n) => nonnegative(n) && n <= Number.MAX_SAFE_INTEGER,
    ) &&
    s.firstMsSum <= s.durationMsSum &&
    s.rateDurationMsSum <= s.durationMsSum &&
    (s.firstMeasuredCount > 0 || s.firstMsSum === 0) &&
    (s.durationMeasuredCount > 0 || s.durationMsSum === 0) &&
    (s.rateMeasuredCount > 0 || (s.outputTokensSum === 0 && s.rateDurationMsSum === 0)) &&
    (s.rateMeasuredCount === 0 || s.rateDurationMsSum > 0)
  );
}

/** Additive native facts fail closed when old/partial/malformed payloads arrive. */
export function validResponseMeasurement(value: PiResponseMeasurement): boolean {
  return Boolean(
    value &&
    (value.generation === undefined ||
      (Number.isSafeInteger(value.generation) && value.generation > 0)) &&
    Number.isSafeInteger(value.sequence) &&
    value.sequence > 0 &&
    Number.isSafeInteger(value.attempt) &&
    value.attempt >= 0 &&
    ["idle", "waiting", "streaming", "tools", "retrying", "compacting", "unavailable"].includes(
      value.phase,
    ) &&
    nonnegative(value.elapsedMs) &&
    optionalNumber(value.firstMs) &&
    optionalNumber(value.lastMs) &&
    (value.firstMs === null || value.firstMs <= value.elapsedMs) &&
    (value.lastMs === null || value.lastMs <= value.elapsedMs) &&
    optionalNumber(value.retryAttempt) &&
    optionalNumber(value.retryDelayMs) &&
    typeof value.rateLimited === "boolean" &&
    (value.callStatistics === undefined || validCallStatistics(value.callStatistics)) &&
    Array.isArray(value.samples) &&
    value.samples.length <= 53 &&
    value.samples.every(
      (s, i) =>
        s &&
        nonnegative(s.atMs) &&
        s.atMs <= value.elapsedMs &&
        nonnegative(s.tokens) &&
        (i === 0 || s.atMs >= value.samples[i - 1].atMs),
    ) &&
    (value.completed === null ||
      (nonnegative(value.completed?.attempt) &&
        nonnegative(value.completed?.durationMs) &&
        optionalNumber(value.completed?.outputTokens))),
  );
}

export function responseMeasurementLabels(observation: PiResponseObservation, now: number) {
  const m = observation.measurement;
  // Receipt calibration never mixes epoch values with native monotonic offsets. A large
  // suspension or backwards wall-clock jump makes extrapolation unavailable until new facts.
  const age = now - observation.receivedAt;
  const clockValid = age >= 0 && age <= 60_000;
  const elapsed = m.elapsedMs + (clockValid ? age : 0);
  const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
  const labels: Array<{ text: string; title: string; detail: string }> = [];
  let hasLiveRate = false;
  if (m.phase === "waiting" || m.phase === "streaming") {
    const latest = m.samples[m.samples.length - 1];
    const cutoff = Math.max(0, elapsed - 5000);
    const baseline = [...m.samples].reverse().find((sample) => sample.atMs <= cutoff);
    const tokens = latest ? Math.max(0, latest.tokens - (baseline?.tokens ?? 0)) : null;
    const rate =
      clockValid && m.firstMs !== null && tokens !== null && elapsed > 0
        ? tokens / (Math.min(elapsed, 5000) / 1000)
        : null;
    if (rate !== null) {
      hasLiveRate = true;
      labels.push({
        text: `Live ~${rate.toFixed(0)} tok/s`,
        title: "Approximate visible-output speed over the recent five seconds.",
        detail:
          "Approximate observed text/thinking/tool-argument output, offline cl100k BPE in bounded blocks; recent 5-second receipt window (100ms buckets). Not provider compute speed or hidden reasoning.",
      });
    }
    labels.push({
      text:
        m.firstMs === null
          ? `Wait ${clockValid ? seconds(elapsed) : "—"}`
          : `First ${seconds(m.firstMs)}`,
      title: "Observed wait from request preparation to first output.",
      detail:
        "Native-observed time from turn_start to first nonempty output; includes app/runtime request preparation, not provider-only latency.",
    });
  } else if (m.phase === "compacting" || m.phase === "retrying") {
    const text =
      m.phase === "compacting"
        ? "Compacting"
        : `Retrying${m.retryAttempt === null ? "" : ` #${m.retryAttempt}`}${m.retryDelayMs === null ? "" : ` · ${seconds(m.retryDelayMs)}`}${m.rateLimited ? " · Rate limited" : ""}`;
    labels.push({
      text,
      title: "Response rate is unavailable during retry or compaction.",
      detail:
        "Response timing excluded or unavailable; no tool/backoff/compaction time is counted as model output.",
    });
  }
  if (hasLiveRate) return labels;
  const last = m.completed;
  const rate =
    last?.outputTokens !== null && last?.outputTokens !== undefined && last.durationMs > 0
      ? last.outputTokens / (last.durationMs / 1000)
      : null;
  labels.push({
    text: `Last ${rate === null ? "—" : `${rate.toFixed(0)} tok/s`}`,
    title:
      rate === null
        ? "Last response speed is unavailable."
        : "Last response speed, including initial wait and pauses.",
    detail:
      rate === null
        ? "Last completed response average unavailable: missing final output usage, correlation, or positive observed duration."
        : "Last completed response: reported output tokens / full native-observed response duration, including first-output wait and gaps. Includes provider-reported reasoning, not comparable to live visible-output estimate.",
  });
  return labels;
}
