export const MEMORY_TREND_CONSTANTS = {
  pollMs: 60_000,
  footprintCacheMs: 30_000,
  historyWindowMs: 6 * 60_000,
  maxSamples: 12,
  collectionTimeToleranceMs: 1_500,
  meaningfulStepKb: 8 * 1024,
  amber: {
    minimumSamples: 4,
    minimumWindowMs: 75_000,
    minimumDeltaKb: 96 * 1024,
    minimumDeltaRatio: 0.2,
    minimumPositiveStepRatio: 0.6,
  },
  red: {
    minimumSamples: 6,
    minimumWindowMs: 135_000,
    minimumDeltaKb: 256 * 1024,
    minimumDeltaRatio: 0.4,
    minimumPositiveStepRatio: 0.8,
  },
} as const;

type MemoryMetric = "footprint" | "unavailable";
type MemoryTrendLevel = "neutral" | "amber" | "red";

interface MemoryTrendSample {
  valueKb: number;
  collectedAtMs: number;
}

export interface MemoryTrendState {
  metric: MemoryMetric | null;
  samples: MemoryTrendSample[];
}

export interface MemoryObservation {
  metric: MemoryMetric;
  valueKb: number | null | undefined;
  observedAtMs: number;
  sourceAgeMs: number | null | undefined;
}

export interface MemoryTrendResult {
  level: MemoryTrendLevel;
  baselineKb: number | null;
  currentKb: number | null;
  deltaKb: number | null;
  deltaRatio: number | null;
  evidenceCount: number;
  windowMs: number;
  reason: string;
}

export function emptyMemoryTrendState(): MemoryTrendState {
  return { metric: null, samples: [] };
}

export function formatMemoryKb(kb: number | null | undefined): string {
  if (!Number.isFinite(kb) || (kb ?? 0) <= 0) return "—";
  const mb = (kb ?? 0) / 1024;
  if (mb < 1024) return `${Math.round(mb)}M`;
  const gb = mb / 1024;
  return gb < 10 ? `${gb.toFixed(1)}G` : `${Math.round(gb)}G`;
}

export function recordMemoryObservation(
  state: MemoryTrendState,
  observation: MemoryObservation,
): MemoryTrendState {
  if (
    observation.metric !== "footprint" ||
    !Number.isFinite(observation.valueKb) ||
    (observation.valueKb ?? 0) <= 0 ||
    !Number.isFinite(observation.observedAtMs)
  ) {
    return { metric: observation.metric, samples: [] };
  }

  const sourceAgeMs =
    Number.isFinite(observation.sourceAgeMs) && (observation.sourceAgeMs ?? 0) > 0
      ? (observation.sourceAgeMs ?? 0)
      : 0;
  const collectedAtMs = observation.observedAtMs - sourceAgeMs;
  const previousSamples = state.metric === "footprint" ? state.samples : [];
  const previous = previousSamples[previousSamples.length - 1];

  // Observations may reuse a backend sample during its cache lifetime.
  // Collection time, rather than value, distinguishes a fresh plateau sample
  // from a repeated cache hit while still allowing equal fresh values.
  if (
    previous &&
    collectedAtMs <= previous.collectedAtMs + MEMORY_TREND_CONSTANTS.collectionTimeToleranceMs
  ) {
    return { metric: "footprint", samples: previousSamples };
  }

  const cutoff = collectedAtMs - MEMORY_TREND_CONSTANTS.historyWindowMs;
  const samples = [
    ...previousSamples.filter((sample) => sample.collectedAtMs >= cutoff),
    { valueKb: observation.valueKb as number, collectedAtMs },
  ].slice(-MEMORY_TREND_CONSTANTS.maxSamples);

  return { metric: "footprint", samples };
}

function meetsThreshold(
  samples: MemoryTrendSample[],
  deltaKb: number,
  deltaRatio: number,
  windowMs: number,
  threshold: (typeof MEMORY_TREND_CONSTANTS)["amber" | "red"],
): boolean {
  if (
    samples.length < threshold.minimumSamples ||
    windowMs < threshold.minimumWindowMs ||
    deltaKb < threshold.minimumDeltaKb ||
    deltaRatio < threshold.minimumDeltaRatio
  ) {
    return false;
  }

  const steps = samples.slice(1).map((sample, index) => sample.valueKb - samples[index].valueKb);
  const positiveSteps = steps.filter(
    (step) => step >= MEMORY_TREND_CONSTANTS.meaningfulStepKb,
  ).length;
  const materialDeclines = steps.filter(
    (step) => step <= -MEMORY_TREND_CONSTANTS.meaningfulStepKb,
  ).length;
  const allowedDeclines = Math.floor(steps.length * 0.15);

  return (
    positiveSteps / steps.length >= threshold.minimumPositiveStepRatio &&
    materialDeclines <= allowedDeclines
  );
}

export function classifyMemoryTrend(state: MemoryTrendState): MemoryTrendResult {
  const samples = state.metric === "footprint" ? state.samples : [];
  if (samples.length === 0) {
    return {
      level: "neutral",
      baselineKb: null,
      currentKb: null,
      deltaKb: null,
      deltaRatio: null,
      evidenceCount: 0,
      windowMs: 0,
      reason: "Waiting for a fresh physical-footprint baseline.",
    };
  }

  const baselineKb = samples[0].valueKb;
  const latest = samples[samples.length - 1];
  const currentKb = latest?.valueKb ?? baselineKb;
  const deltaKb = currentKb - baselineKb;
  const deltaRatio = baselineKb > 0 ? deltaKb / baselineKb : 0;
  const windowMs = (latest?.collectedAtMs ?? 0) - samples[0].collectedAtMs;

  if (meetsThreshold(samples, deltaKb, deltaRatio, windowMs, MEMORY_TREND_CONSTANTS.red)) {
    return {
      level: "red",
      baselineKb,
      currentKb,
      deltaKb,
      deltaRatio,
      evidenceCount: samples.length,
      windowMs,
      reason: "Strong sustained physical-footprint growth; investigate if it does not plateau.",
    };
  }

  if (meetsThreshold(samples, deltaKb, deltaRatio, windowMs, MEMORY_TREND_CONSTANTS.amber)) {
    return {
      level: "amber",
      baselineKb,
      currentKb,
      deltaKb,
      deltaRatio,
      evidenceCount: samples.length,
      windowMs,
      reason: "Sustained physical-footprint growth; watch for a plateau.",
    };
  }

  return {
    level: "neutral",
    baselineKb,
    currentKb,
    deltaKb,
    deltaRatio,
    evidenceCount: samples.length,
    windowMs,
    reason:
      samples.length < MEMORY_TREND_CONSTANTS.amber.minimumSamples
        ? `Collecting fresh footprint evidence (${samples.length}/${MEMORY_TREND_CONSTANTS.amber.minimumSamples} samples).`
        : "Recent physical footprint is stable or growth is not sustained.",
  };
}
