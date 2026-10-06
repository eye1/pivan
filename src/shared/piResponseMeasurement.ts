/** Native monotonic receipt offsets, never provider compute time or transcript timestamps. */
export interface PiResponseMeasurement {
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
}

export interface PiResponseObservation {
  measurement: PiResponseMeasurement;
  receivedAt: number;
}

const nonnegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const optionalNumber = (value: unknown) => value === null || nonnegative(value);

/** Additive native facts fail closed when old/partial/malformed payloads arrive. */
export function validResponseMeasurement(value: PiResponseMeasurement): boolean {
  return Boolean(
    value &&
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
  const labels: Array<{ text: string; title: string }> = [];
  if (m.phase === "waiting" || m.phase === "streaming") {
    const latest = m.samples[m.samples.length - 1];
    const cutoff = Math.max(0, elapsed - 5000);
    const baseline = [...m.samples].reverse().find((sample) => sample.atMs <= cutoff);
    const tokens = latest ? Math.max(0, latest.tokens - (baseline?.tokens ?? 0)) : null;
    const rate =
      clockValid && m.firstMs !== null && tokens !== null && elapsed > 0
        ? tokens / (Math.min(elapsed, 5000) / 1000)
        : null;
    labels.push({
      text: `Live ${rate === null ? "—" : `~${rate.toFixed(0)} tok/s`}`,
      title:
        "Approximate observed text/thinking/tool-argument output, offline cl100k BPE in bounded blocks; recent 5-second receipt window (100ms buckets). Not provider compute speed or hidden reasoning.",
    });
    labels.push({
      text:
        m.firstMs === null
          ? `Wait ${clockValid ? seconds(elapsed) : "—"}`
          : `First ${seconds(m.firstMs)}`,
      title:
        "Native-observed time from turn_start to first nonempty output; includes app/runtime request preparation, not provider-only latency.",
    });
    if (m.lastMs !== null)
      labels.push({
        text: `Gap ${clockValid ? seconds(elapsed - m.lastMs) : "—"}`,
        title:
          "Time since last observed nonempty model output; unavailable after clock discontinuity until fresh native facts.",
      });
  } else if (m.phase !== "idle") {
    const text =
      m.phase === "tools"
        ? "Tools running"
        : m.phase === "compacting"
          ? "Compacting"
          : m.phase === "retrying"
            ? `Retrying${m.retryAttempt === null ? "" : ` #${m.retryAttempt}`}${m.retryDelayMs === null ? "" : ` · ${seconds(m.retryDelayMs)}`}${m.rateLimited ? " · Rate limited" : ""}`
            : "Live —";
    labels.push({
      text,
      title:
        "Response timing excluded or unavailable; no tool/backoff/compaction time is counted as model output.",
    });
  }
  const last = m.completed;
  const rate =
    last?.outputTokens !== null && last?.outputTokens !== undefined && last.durationMs > 0
      ? last.outputTokens / (last.durationMs / 1000)
      : null;
  labels.push({
    text: `Last ${rate === null ? "—" : `${rate.toFixed(0)} tok/s`}`,
    title:
      rate === null
        ? "Last completed response average unavailable: missing final output usage, correlation, or positive observed duration."
        : "Last completed response: reported output tokens / full native-observed response duration, including first-output wait and gaps. Includes provider-reported reasoning, not comparable to live visible-output estimate.",
  });
  return labels;
}
