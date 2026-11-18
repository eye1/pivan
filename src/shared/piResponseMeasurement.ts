/** Native monotonic receipt offsets, never provider compute time or transcript timestamps. */
interface PiAnswerSummary {
  firstMsSum: number;
  firstMeasuredCount: number;
  outputTokensSum: number;
  outputMsSum: number;
  rateMeasuredCount: number;
}
interface PiAnswer {
  firstMs: number | null;
  outputMs: number;
  outputTokens: number | null;
}
interface PiTextOutput {
  outputMs: number;
  outputTokens: number | null;
}
interface PiTextSummary {
  outputTokensSum: number;
  outputMsSum: number;
  rateMeasuredCount: number;
}
interface PiCallSummary {
  answer?: PiAnswerSummary;
  text?: PiTextSummary;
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

interface PiModelOutput {
  /** Explicit native meaning; absent legacy identity never implies generation evidence. */
  rateBasis?: "nativeDelivery" | "upstreamStream" | "generationUnavailable" | "unknown";
  finalizedTokens: number;
  activeTokens: number;
  finalizedAttempts: number;
  complete: boolean;
  subtype: "text" | "arguments" | "thinking" | null;
  /** Absent on older native clients; partial identifies a fresh measured epoch. */
  decode?: {
    basis: "nativeChunks" | "upstreamChunks";
    tokens: number;
    elapsedMs: number;
    coverage?: "partial";
  } | null;
}

export interface PiResponseMeasurement {
  /** Runtime-only, never restored from text-only saved statistics. */
  modelOutput?: PiModelOutput;
  throughputBasis?: "textStream";
  generation?: number;
  sequence: number;
  attempt: number;
  phase: "idle" | "waiting" | "streaming" | "tools" | "retrying" | "compacting" | "unavailable";
  elapsedMs: number;
  /** Text-block elapsed time only when throughputBasis is textStream. */
  outputElapsedMs?: number;
  outputActive?: boolean;
  firstMs: number | null;
  lastMs: number | null;
  samples: Array<{ atMs: number; tokens: number }>;
  completed: {
    attempt: number;
    durationMs: number;
    outputTokens: number | null;
    answer?: PiAnswer | null;
    text?: PiTextOutput | null;
  } | null;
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
    (s.rateMeasuredCount === 0 || s.rateDurationMsSum > 0) &&
    (s.text === undefined ||
      ([s.text.outputTokensSum, s.text.outputMsSum].every(nonnegative) &&
        [s.text.outputTokensSum, s.text.outputMsSum].every((n) => n <= Number.MAX_SAFE_INTEGER) &&
        Number.isSafeInteger(s.text.rateMeasuredCount) &&
        s.text.rateMeasuredCount >= 0 &&
        s.text.rateMeasuredCount <= Math.min(s.completed, s.durationMeasuredCount) &&
        s.text.outputMsSum <= s.durationMsSum &&
        (s.text.rateMeasuredCount > 0
          ? s.text.outputMsSum > 0
          : s.text.outputMsSum === 0 && s.text.outputTokensSum === 0))) &&
    (s.answer === undefined ||
      ([s.answer.firstMsSum, s.answer.outputTokensSum, s.answer.outputMsSum].every(
        (n) => nonnegative(n) && n <= Number.MAX_SAFE_INTEGER,
      ) &&
        [s.answer.firstMeasuredCount, s.answer.rateMeasuredCount].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ) &&
        s.answer.firstMeasuredCount <= s.durationMeasuredCount &&
        s.answer.rateMeasuredCount <= Math.min(s.completed, s.durationMeasuredCount) &&
        s.answer.firstMsSum <= s.durationMsSum &&
        s.answer.outputMsSum <= s.durationMsSum &&
        (s.answer.firstMeasuredCount > 0 || s.answer.firstMsSum === 0) &&
        (s.answer.rateMeasuredCount > 0
          ? s.answer.outputMsSum > 0
          : s.answer.outputMsSum === 0 && s.answer.outputTokensSum === 0)))
  );
}

function validModelOutput(m: PiResponseMeasurement): boolean {
  const output = m.modelOutput;
  if (output === undefined) return true;
  return Boolean(
    output &&
    m.generation &&
    Object.keys(output).every((key) =>
      [
        "rateBasis",
        "finalizedTokens",
        "activeTokens",
        "finalizedAttempts",
        "complete",
        "subtype",
        "decode",
      ].includes(key),
    ) &&
    (output.rateBasis === undefined ||
      ["nativeDelivery", "upstreamStream", "generationUnavailable", "unknown"].includes(
        output.rateBasis,
      )) &&
    (output.decode == null ||
      (Object.keys(output.decode).every((key) =>
        ["basis", "tokens", "elapsedMs", "coverage"].includes(key),
      ) &&
        (output.complete === true
          ? output.decode.coverage === undefined
          : output.decode.coverage === "partial") &&
        output.decode.basis ===
          (output.rateBasis === "upstreamStream" ? "upstreamChunks" : "nativeChunks") &&
        Number.isSafeInteger(output.decode.tokens) &&
        output.decode.tokens >= 0 &&
        output.decode.tokens <= output.finalizedTokens + output.activeTokens &&
        Number.isSafeInteger(output.decode.elapsedMs) &&
        output.decode.elapsedMs > 0 &&
        output.decode.elapsedMs <= Number.MAX_SAFE_INTEGER &&
        m.attempt > 0)) &&
    [output.finalizedTokens, output.activeTokens, output.finalizedAttempts].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) &&
    Number.isSafeInteger(output.finalizedTokens + output.activeTokens) &&
    output.finalizedAttempts <= m.attempt &&
    (output.finalizedAttempts > 0 || output.finalizedTokens === 0) &&
    typeof output.complete === "boolean" &&
    (!output.complete ||
      output.finalizedAttempts + (m.phase === "waiting" || m.phase === "streaming" ? 1 : 0) ===
        m.attempt) &&
    (m.phase !== "waiting" || (output.activeTokens === 0 && output.subtype === null)) &&
    [null, "text", "arguments", "thinking"].includes(output.subtype) &&
    (["waiting", "streaming"].includes(m.phase) ||
      (output.activeTokens === 0 && output.subtype === null)),
  );
}

/** Additive native facts fail closed when old/partial/malformed payloads arrive. */
export function validResponseMeasurement(value: PiResponseMeasurement): boolean {
  return Boolean(
    value &&
    (value.throughputBasis === undefined || value.throughputBasis === "textStream") &&
    (value.generation === undefined ||
      (Number.isSafeInteger(value.generation) && value.generation > 0)) &&
    Number.isSafeInteger(value.sequence) &&
    value.sequence > 0 &&
    Number.isSafeInteger(value.attempt) &&
    value.attempt >= 0 &&
    ["idle", "waiting", "streaming", "tools", "retrying", "compacting", "unavailable"].includes(
      value.phase,
    ) &&
    validModelOutput(value) &&
    nonnegative(value.elapsedMs) &&
    (value.outputElapsedMs === undefined ||
      (nonnegative(value.outputElapsedMs) &&
        value.outputElapsedMs <= value.elapsedMs &&
        typeof value.outputActive === "boolean" &&
        (value.throughputBasis === "textStream" ||
          (value.firstMs === null
            ? !value.outputActive && value.outputElapsedMs === 0
            : value.outputElapsedMs <= value.elapsedMs - value.firstMs)))) &&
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
        s.atMs <= (value.outputElapsedMs ?? value.elapsedMs) &&
        nonnegative(s.tokens) &&
        (i === 0 || s.atMs >= value.samples[i - 1].atMs),
    ) &&
    (value.completed === null ||
      (nonnegative(value.completed?.attempt) &&
        nonnegative(value.completed?.durationMs) &&
        optionalNumber(value.completed?.outputTokens) &&
        (value.completed.text == null ||
          (value.throughputBasis === "textStream" &&
            nonnegative(value.completed.text.outputMs) &&
            value.completed.text.outputMs <= value.completed.durationMs &&
            optionalNumber(value.completed.text.outputTokens))) &&
        (value.completed.answer == null ||
          (optionalNumber(value.completed.answer.firstMs) &&
            (value.completed.answer.firstMs === null ||
              value.completed.answer.firstMs <= value.completed.durationMs) &&
            nonnegative(value.completed.answer.outputMs) &&
            value.completed.answer.outputMs <=
              value.completed.durationMs - (value.completed.answer.firstMs ?? 0) &&
            optionalNumber(value.completed.answer.outputTokens))))),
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
  if (m.phase === "waiting" || m.phase === "streaming") {
    const latest = m.samples[m.samples.length - 1];
    const outputElapsed = (m.outputElapsedMs ?? 0) + (m.outputActive && clockValid ? age : 0);
    const cutoff = Math.max(0, outputElapsed - 5000);
    const baseline =
      cutoff > 0 ? [...m.samples].reverse().find((sample) => sample.atMs <= cutoff) : undefined;
    const tokens = latest ? Math.max(0, latest.tokens - (baseline?.tokens ?? 0)) : null;
    const rate =
      clockValid &&
      m.outputActive === true &&
      m.throughputBasis === "textStream" &&
      m.outputElapsedMs !== undefined &&
      tokens !== null &&
      outputElapsed > 0
        ? tokens / (Math.min(outputElapsed, 5000) / 1000)
        : null;
    if (rate !== null) {
      labels.push({
        text: `Live ${Math.round(rate)} tok/s`,
        title: "Approximate text speed over five seconds of text-stream time.",
        detail:
          "Approximate text tokens, offline cl100k BPE; recent five seconds inside text start/end boundaries, including the first-chunk wait. Thinking and tools are excluded. Native receipt observation, not provider compute speed.",
      });
    }
    labels.push({
      text:
        m.firstMs === null || m.outputElapsedMs === undefined
          ? `Wait ${clockValid ? seconds(elapsed) : "—"}`
          : `First ${seconds(m.firstMs)}`,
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
      title: "Response rate is unavailable during retry or compaction.",
      detail:
        "Response timing excluded or unavailable; no tool/backoff/compaction time is counted as model output.",
    });
  }
  return labels;
}
