import { describe, expect, it } from "vitest";
import type { MemoryHistory, MemorySnapshot, PiMemoryObservation } from "../shared/diagnostics";
import {
  acceptMemoryAttempt,
  emptyMemoryDisplayState,
  pruneMemoryDisplay,
  selectMemoryDisplay,
} from "../shared/diagnostics/memoryDisplay";
import { MEMORY_TREND_CONSTANTS } from "../shared/diagnostics/memoryTrend";
import { footprintBucket, memorySnapshot, piMemory } from "./factories/memorySnapshot";

const now = 30_000_000;
const minute = 60_000;
const mb = 1024;
const snapshot = (patch: Partial<MemorySnapshot> = {}) =>
  memorySnapshot({ measuredAtMs: now, sampleId: "first", ...patch });
const secondary = (patch: Partial<PiMemoryObservation> = {}) =>
  piMemory({ measuredAtMs: now, ...patch });
const accept = (sample: MemorySnapshot | null, at = now) =>
  acceptMemoryAttempt(emptyMemoryDisplayState(), sample, at);
const retained: MemoryHistory = {
  appIdentity: snapshot().appIdentity,
  revision: 10,
  samples: [
    { sampleId: "past", valueKb: mb, backendKb: 0, frontendKb: mb, collectedAtMs: now - minute },
  ],
  reloads: [{ sequence: 1, atMs: now - 30_000 }],
};

describe("primary footprint", () => {
  it.each([
    { label: "unverified", patch: { attributionStatus: "unavailable" } },
    { label: "missing identity", patch: { appIdentity: null } },
    { label: "incomplete cohort", patch: { webContentFootprint: footprintBucket(1, 200) } },
    {
      label: "empty total",
      patch: { appFootprintKb: 0, webContentFootprint: footprintBucket(2, 0) },
    },
    ...[null, NaN, Infinity, -1].map((appFootprintKb) => ({
      label: `backend ${appFootprintKb}`,
      patch: { appFootprintKb },
    })),
    ...[NaN, Infinity, -1].map((value) => ({
      label: `frontend ${value}`,
      patch: { webContentFootprint: footprintBucket(2, value) },
    })),
  ] satisfies { label: string; patch: Partial<MemorySnapshot> }[])(
    "rejects $label",
    ({ patch }) => {
      expect(selectMemoryDisplay(snapshot(patch))).toBeNull();
    },
  );

  it("accepts real zero components and uses the legacy footprint status when needed", () => {
    expect(
      selectMemoryDisplay(snapshot({ appFootprintKb: 0, primaryFootprintStatus: undefined })),
    ).toEqual({ metric: "footprint", backendKb: 0, frontendKb: 64 * mb, totalKb: 64 * mb });
  });

  it.each(["timeout", "parse_failed", "unavailable", "not_macos", "partial"] as const)(
    "rejects %s even with verified identity and resident numbers",
    (primaryFootprintStatus) => {
      const withLegacyResidentData = {
        ...snapshot({ primaryFootprintStatus, primaryFootprintError: "incomplete footprint" }),
        appRssKb: 9_000_000,
        webContentTotalRssKb: 9_000_000,
      };
      const state = accept(withLegacyResidentData);
      expect(state).toMatchObject({
        settled: true,
        pending: false,
        lastGood: null,
        failure: "incomplete footprint",
      });
      expect(state.trend.samples).toEqual([]);
    },
  );

  it.each([
    ["replayed ID", snapshot({ measuredAtMs: now + minute })],
    ["out of order", snapshot({ sampleId: "older", measuredAtMs: now - minute })],
    ["same measurement time", snapshot({ sampleId: "equal" })],
    ["future", snapshot({ sampleId: "future", measuredAtMs: now + minute + 1501 })],
  ] as const)("keeps value, time and history unchanged on %s", (label, sample) => {
    const good = accept(snapshot());
    const next = acceptMemoryAttempt(good, { ...sample, appFootprintKb: 900 * mb }, now + minute);
    expect(next.lastGood).toEqual(good.lastGood);
    expect(next.trend).toEqual(good.trend);
    expect(next.failure !== null).toBe(label === "future");
  });

  it("clears values, Pi and history on a failed new birth", () => {
    const good = accept(snapshot({ history: retained, piMemory: secondary() }));
    const reset = acceptMemoryAttempt(
      good,
      snapshot({ appIdentity: "new-birth", sampleId: null, history: retained }),
      now,
    );
    expect(reset).toMatchObject({
      appIdentity: "new-birth",
      lastGood: null,
      piMemory: null,
      historyRevision: -1,
      reloads: [],
    });
    expect(reset.trend.samples).toEqual([]);
  });
});

describe("independent Pi admission", () => {
  it.each([
    ["missing", undefined],
    ["unavailable without reason", secondary({ status: "unavailable", totalKb: null })],
    ["negative total", secondary({ totalKb: -1 })],
    ["NaN total", secondary({ totalKb: NaN })],
    ["process cap exceeded", secondary({ processCount: 129 })],
    ["nonzero total with no processes", secondary({ processCount: 0 })],
    ["negative skip count", secondary({ skippedCount: -1 })],
    ["fractional skip count", secondary({ skippedCount: 1.5 })],
    ["skip cap exceeded", secondary({ skippedCount: 257 })],
    ["missing time", secondary({ measuredAtMs: null })],
    ["infinite time", secondary({ measuredAtMs: Infinity })],
    ["foreign birth", secondary({ appIdentity: "foreign" })],
    ["future time", secondary({ measuredAtMs: now + 1501 })],
  ] as const)("rejects %s without affecting primary", (_, pi) => {
    expect(accept(snapshot({ piMemory: pi }))).toMatchObject({
      piMemory: null,
      lastGood: { display: { totalKb: 96 * mb } },
    });
  });

  it("admits legacy and fresh Pi on primary replay or failure, but drops older data and clears on rejection", () => {
    const first = snapshot({ piMemory: secondary({ measuredAtMs: now - 20_000 }) });
    const good = accept(first);
    expect(good.piMemory).toMatchObject({ totalKb: 320 * mb, skippedCount: 0 });
    const replay = acceptMemoryAttempt(
      good,
      { ...first, piMemory: secondary({ totalKb: 640 * mb }) },
      now + minute,
    );
    expect(replay.piMemory).toMatchObject({ totalKb: 640 * mb, measuredAtMs: now });
    expect(replay.lastGood).toEqual(good.lastGood);
    expect(replay.trend).toEqual(good.trend);
    const failed = acceptMemoryAttempt(
      replay,
      snapshot({
        sampleId: null,
        piMemory: secondary({ totalKb: 960 * mb, measuredAtMs: now + minute }),
      }),
      now + 2 * minute,
    );
    expect(failed.piMemory).toMatchObject({ totalKb: 960 * mb });
    expect(failed.lastGood).toEqual(good.lastGood);
    expect(acceptMemoryAttempt(failed, first, now + 2 * minute).piMemory).toBeNull();
    expect(acceptMemoryAttempt(failed, null, now + 2 * minute).piMemory).toBeNull();
    expect(
      acceptMemoryAttempt(
        failed,
        snapshot({
          sampleId: "fresh",
          measuredAtMs: now + 2 * minute,
          piMemory: secondary({ measuredAtMs: now + 2 * minute }),
        }),
        now + 2 * minute,
      ).piMemory,
    ).toMatchObject({ totalKb: 320 * mb });
  });
});

describe("native history", () => {
  it("hydrates the same cut in a new document and an empty cut on a fresh native run", () => {
    const sample = snapshot({
      history: {
        ...retained,
        samples: [
          {
            sampleId: "earlier",
            valueKb: mb,
            backendKb: 0,
            frontendKb: mb,
            collectedAtMs: now - 2 * minute,
          },
          ...retained.samples,
        ],
        reloads: [
          { sequence: 1, atMs: now - minute },
          { sequence: 2, atMs: now - 30_000 },
        ],
      },
    });
    const first = accept(sample);
    expect(first.trend.samples).toEqual([
      { valueKb: mb, backendKb: 0, frontendKb: mb, collectedAtMs: now - 2 * minute },
      { valueKb: mb, backendKb: 0, frontendKb: mb, collectedAtMs: now - minute },
      { valueKb: 96 * mb, backendKb: 32 * mb, frontendKb: 64 * mb, collectedAtMs: now },
    ]);
    expect(first.reloads).toEqual(sample.history?.reloads);
    expect(accept(sample)).toEqual(first);
    const fresh = accept(
      snapshot({
        appIdentity: "fresh-native",
        history: { appIdentity: "fresh-native", revision: 0, samples: [], reloads: [] },
      }),
    );
    expect(fresh.trend.samples).toEqual(first.trend.samples.slice(-1));
    expect(fresh.reloads).toEqual([]);
  });

  it.each([
    ["older revision", { revision: 9, samples: [], reloads: [] }],
    ["foreign birth", { appIdentity: "foreign" }],
    ["nonfinite revision", { revision: NaN }],
    ["nonfinite point", { samples: [{ ...retained.samples[0], valueKb: Infinity }] }],
    [
      "incomplete split",
      { samples: [{ ...retained.samples[0], frontendKb: undefined as unknown as number }] },
    ],
    ["mismatched split", { samples: [{ ...retained.samples[0], backendKb: 1 }] }],
    ["too many points", { samples: Array.from({ length: 362 }, () => retained.samples[0]) }],
    ["invalid reload sequence", { reloads: [{ sequence: 0, atMs: now }] }],
    ["invalid reload time", { reloads: [{ sequence: 1, atMs: NaN }] }],
    ["too many reloads", { reloads: Array.from({ length: 2049 }, () => retained.reloads[0]) }],
  ] satisfies [string, Partial<MemoryHistory>][])(
    "rejects %s without rewriting retained history",
    (_, patch) => {
      const good = accept(snapshot({ history: retained }));
      const next = acceptMemoryAttempt(good, snapshot({ history: { ...retained, ...patch } }), now);
      expect(next).toEqual(good);
    },
  );

  it("hydrates 361 points without promoting history to last-good; prunes at six hours + 1 ms", () => {
    const cutoff = now - MEMORY_TREND_CONSTANTS.historyWindowMs;
    const history = {
      ...retained,
      samples: Array.from({ length: 361 }, (_, i) => ({
        sampleId: `retained-${i}`,
        valueKb: mb,
        backendKb: 0,
        frontendKb: mb,
        collectedAtMs: cutoff + i * minute,
      })),
      reloads: [{ sequence: 1, atMs: cutoff }],
    };
    const good = accept(snapshot({ sampleId: null, history }));
    expect(good.trend.samples).toHaveLength(361);
    expect(good.reloads).toEqual(history.reloads);
    expect(good.lastGood).toBeNull();
    expect(pruneMemoryDisplay(good, now)).toBe(good);
    const expired = pruneMemoryDisplay({ ...good, pending: true }, now + 1);
    expect(expired.trend.samples).toHaveLength(360);
    expect(expired.reloads).toEqual([]);
  });

  it.each([
    ["failed", null],
    ["replayed", snapshot()],
    ["out of order", snapshot({ sampleId: "older", measuredAtMs: now - 1 })],
  ] as const)("prunes a %s attempt and keeps only in-window values on recovery", (_, attempt) => {
    const good = accept(snapshot());
    const cutoff = now + MEMORY_TREND_CONSTANTS.historyWindowMs;
    expect(acceptMemoryAttempt(good, attempt, cutoff).trend.samples).toHaveLength(1);
    const expired = acceptMemoryAttempt(good, attempt, cutoff + 1);
    expect(expired.trend.samples).toEqual([]);
    expect(expired.lastGood).toEqual(good.lastGood);
    const fresh = snapshot({ sampleId: "fresh", measuredAtMs: cutoff + 1 });
    expect(acceptMemoryAttempt(expired, fresh, cutoff + 1).trend.samples).toHaveLength(1);
  });

  it("keeps in-window history after a brief failure and prunes markers beyond their separate cutoff", () => {
    const good = accept(snapshot({ history: retained }));
    const failed = acceptMemoryAttempt(good, null, now + minute);
    const fresh = snapshot({ sampleId: "fresh", measuredAtMs: now + 2 * minute });
    expect(acceptMemoryAttempt(failed, fresh, now + 2 * minute).trend.samples).toHaveLength(3);
    const cutoff = retained.reloads[0].atMs + MEMORY_TREND_CONSTANTS.historyWindowMs;
    expect(acceptMemoryAttempt(failed, null, cutoff).reloads).toEqual(retained.reloads);
    expect(acceptMemoryAttempt(failed, null, cutoff + 1).reloads).toEqual([]);
  });
});
