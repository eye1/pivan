export const MEMORY_TREND_CONSTANTS = {
  pollMs: 60_000,
  footprintCacheMs: 30_000,
  historyWindowMs: 24 * 60 * 60_000,
  // One day at the minute cadence, including both window boundaries; current run only.
  maxSamples: 1441,
  collectionTimeToleranceMs: 1_500,
} as const;

type MemoryMetric = "footprint" | "unavailable";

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

/** Explicit-clock pruning also runs during failures, cache replays and idle collection. */
export function pruneMemoryHistory(state: MemoryTrendState, now: number): MemoryTrendState {
  const cutoff = now - MEMORY_TREND_CONSTANTS.historyWindowMs;
  const samples = state.samples
    .filter(({ collectedAtMs }) => collectedAtMs >= cutoff && collectedAtMs <= now)
    .slice(-MEMORY_TREND_CONSTANTS.maxSamples);
  return samples.length === state.samples.length ? state : { ...state, samples };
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
  const retained = pruneMemoryHistory(state, observation.observedAtMs);
  const previousSamples = state.metric === "footprint" ? retained.samples : [];
  const previous =
    state.metric === "footprint" ? state.samples[state.samples.length - 1] : undefined;

  // Observations may reuse a backend sample during its cache lifetime.
  // Collection time, rather than value, distinguishes a fresh plateau sample
  // from a repeated cache hit while still allowing equal fresh values.
  if (
    collectedAtMs < observation.observedAtMs - MEMORY_TREND_CONSTANTS.historyWindowMs ||
    (previous &&
      collectedAtMs <= previous.collectedAtMs + MEMORY_TREND_CONSTANTS.collectionTimeToleranceMs)
  ) {
    return { metric: "footprint", samples: previousSamples };
  }

  const samples = [
    ...previousSamples,
    { valueKb: observation.valueKb as number, collectedAtMs },
  ].slice(-MEMORY_TREND_CONSTANTS.maxSamples);

  return { metric: "footprint", samples };
}
