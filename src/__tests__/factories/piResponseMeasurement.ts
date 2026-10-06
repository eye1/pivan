import type { PiResponseMeasurement } from "../../shared/piResponseMeasurement";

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
