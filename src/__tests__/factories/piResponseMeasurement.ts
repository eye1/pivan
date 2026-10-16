import type { PiCallStatistics, PiResponseMeasurement } from "../../shared/piResponseMeasurement";

export function callStatisticsFixture(overrides: Partial<PiCallStatistics> = {}): PiCallStatistics {
  return {
    summary: {
      calls: 5,
      retries: 2,
      completed: 2,
      failures: 1,
      cancelled: 0,
      interrupted: 1,
      incomplete: 0,
      pending: 1,
      firstMsSum: 2500,
      firstMeasuredCount: 2,
      durationMsSum: 8000,
      durationMeasuredCount: 3,
      outputTokensSum: 100,
      rateDurationMsSum: 7000,
      rateMeasuredCount: 2,
    },
    persistence: "saved",
    restored: true,
    sessionPath: null,
    ...overrides,
  };
}

export function partialCoverageCallStatisticsFixture(): PiCallStatistics {
  const fixture = callStatisticsFixture();
  return {
    ...fixture,
    summary: {
      ...fixture.summary,
      completed: 4,
      failures: 1,
      interrupted: 0,
      pending: 0,
      firstMsSum: 2000,
      firstMeasuredCount: 2,
      rateMeasuredCount: 2,
    },
  };
}

export function measurementFixture(
  overrides: Partial<PiResponseMeasurement> = {},
): PiResponseMeasurement {
  return {
    sequence: 1,
    attempt: 2,
    phase: "streaming",
    elapsedMs: 4500,
    firstMs: 2000,
    lastMs: 4000,
    samples: [
      { atMs: 0, tokens: 0 },
      { atMs: 2000, tokens: 40 },
      { atMs: 4000, tokens: 90 },
    ],
    completed: { attempt: 1, durationMs: 5000, outputTokens: 100 },
    retryAttempt: null,
    retryDelayMs: null,
    rateLimited: false,
    ...overrides,
  };
}
