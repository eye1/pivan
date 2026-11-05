import type { PiCallStatistics, PiResponseMeasurement } from "../../shared/piResponseMeasurement";

export function callStatisticsFixture(overrides: Partial<PiCallStatistics> = {}): PiCallStatistics {
  return {
    summary: {
      answer: {
        firstMsSum: 2500,
        firstMeasuredCount: 2,
        outputTokensSum: 100,
        outputMsSum: 7000,
        rateMeasuredCount: 2,
      },
      text: { outputTokensSum: 100, outputMsSum: 7000, rateMeasuredCount: 2 },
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
      answer: { ...fixture.summary.answer!, firstMsSum: 2000 },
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
    throughputBasis: "textStream",
    sequence: 1,
    attempt: 2,
    phase: "streaming",
    elapsedMs: 4500,
    outputElapsedMs:
      overrides.firstMs === null
        ? 0
        : Math.max(0, (overrides.elapsedMs ?? 4500) - (overrides.firstMs ?? 2000)),
    outputActive: overrides.firstMs !== null && (overrides.phase ?? "streaming") === "streaming",
    firstMs: 2000,
    lastMs: 4000,
    samples:
      overrides.firstMs === null
        ? []
        : [
            { atMs: 0, tokens: 0 },
            { atMs: 0, tokens: 40 },
            { atMs: 2000, tokens: 90 },
          ],
    completed: {
      attempt: 1,
      durationMs: 5000,
      outputTokens: 100,
      answer: { firstMs: 2000, outputMs: 3000, outputTokens: 60 },
      text: { outputMs: 3000, outputTokens: 60 },
    },
    retryAttempt: null,
    retryDelayMs: null,
    rateLimited: false,
    ...overrides,
  };
}
