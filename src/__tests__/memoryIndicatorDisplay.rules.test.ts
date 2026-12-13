import { expect, it } from "vitest";
import { projectMemoryIndicator } from "../features/preferences/domain/memoryIndicatorDisplay";
import { acceptMemoryAttempt, emptyMemoryDisplayState } from "../shared/diagnostics/memoryDisplay";
import type { PiMemoryUnavailableReason } from "../shared/diagnostics";
import { footprintBucket, memorySnapshot, piMemory } from "./factories/memorySnapshot";

const now = 30_000_000;
const empty = emptyMemoryDisplayState();
const first = memorySnapshot({ measuredAtMs: now });
const good = acceptMemoryAttempt(empty, first, now);
const failed = acceptMemoryAttempt(good, null, now);

it.each([
  {
    name: "loading",
    memory: empty,
    elapsed: 0,
    state: "loading",
    value: "—",
    caption: "Loading memory snapshot",
  },
  {
    name: "unknown",
    memory: acceptMemoryAttempt(empty, null, now),
    elapsed: 0,
    state: "unknown",
    value: "?",
    caption: "Memory unknown; Verified physical footprint unavailable.",
  },
  {
    name: "unknown without a reported reason",
    memory: { ...empty, settled: true },
    elapsed: 0,
    state: "unknown",
    value: "?",
    caption: "Memory unknown; verified footprint unavailable.",
  },
  {
    name: "clock before measurement",
    memory: good,
    elapsed: -1,
    state: "neutral",
    value: "96M",
    caption: "Physical footprint — measured 0s ago.",
  },
  {
    name: "fresh through the cache cutoff",
    memory: good,
    elapsed: 90_000,
    state: "neutral",
    value: "96M",
    caption: "Physical footprint — measured 1m 30s ago.",
  },
  {
    name: "aged past the cache cutoff",
    memory: good,
    elapsed: 90_001,
    state: "stale",
    value: "96M",
    caption: "Stale physical footprint — measured 1m 30s ago; awaiting a fresh sample.",
  },
  {
    name: "pending with last-good",
    memory: { ...good, pending: true },
    elapsed: 60_000,
    state: "stale",
    value: "96M",
    caption: "Stale physical footprint — measured 1m 0s ago; collection pending.",
  },
  {
    name: "failed before the age cutoff",
    memory: failed,
    elapsed: 60_000,
    state: "stale",
    value: "96M",
    caption:
      "Stale physical footprint — measured 1m 0s ago; Verified physical footprint unavailable.",
  },
  {
    name: "failed and pending with a native reason",
    memory: { ...failed, pending: true, failure: "incomplete footprint" },
    elapsed: 125_000,
    state: "stale",
    value: "96M",
    caption: "Stale physical footprint — measured 2m 5s ago; incomplete footprint.",
  },
  {
    name: "age in hours",
    memory: good,
    elapsed: 3_720_000,
    state: "stale",
    value: "96M",
    caption: "Stale physical footprint — measured 1h 2m ago; awaiting a fresh sample.",
  },
])(
  "projects $name without substituting a fresh value or stale graph",
  ({ memory, elapsed, state, value, caption }) => {
    const view = projectMemoryIndicator(memory, now + elapsed);
    const backend = memory.lastGood ? "32M" : "—";
    const frontend = memory.lastGood ? "64M" : "—";
    const piValue = memory.settled ? "unavailable" : "loading";
    const copyText = `${caption}\nBackend ${backend}\nFrontend ${frontend}\nCLI processes ${piValue} · not included in total`;
    expect(view).toMatchObject({
      state,
      value,
      metricText: caption,
      backend,
      frontend,
      piValue,
      copyText,
      accessibleName: `Memory ${value}. ${copyText}`,
    });
    expect(view.samples).toEqual(state === "neutral" ? memory.trend.samples : []);
  },
);

it.each([
  ["stable", [500, 500, 500]],
  ["falling", [850, 780, 710, 640, 570, 500]],
  ["isolated spike", [500, 500, 780, 501, 500, 502]],
  ["formerly amber growth", [500, 540, 580, 620]],
  ["formerly red growth", [500, 570, 640, 710, 780, 850]],
] as const)("keeps fresh %s history neutral, excluding diagnostic and Pi totals", (_, values) => {
  let memory = empty;
  values.forEach((value, i) => {
    const time = now + i * 60_000;
    memory = acceptMemoryAttempt(
      memory,
      memorySnapshot({
        sampleId: `sample-${i}`,
        measuredAtMs: time,
        appFootprintKb: value * 1024,
        webContentCount: 0,
        webContentFootprint: footprintBucket(0, 0),
        diagnosticFootprintStatus: "unavailable",
        piMemory: piMemory({ measuredAtMs: time, totalKb: (320 + i) * 1024, skippedCount: 3 }),
      }),
      time,
    );
    const view = projectMemoryIndicator(memory, time);
    expect(view).toMatchObject({
      state: "neutral",
      value: `${value}M`,
      frontend: "0M",
      piValue: `${320 + i}M`,
    });
    expect(view.samples.map(({ valueKb }) => valueKb / 1024)).toEqual(values.slice(0, i + 1));
  });
});

it.each([
  {
    name: "verified empty",
    patch: { totalKb: 0, processCount: 0 },
    elapsed: 0,
    pending: false,
    value: "0M",
    suffix: "",
  },
  {
    name: "all skipped",
    patch: { totalKb: 0, processCount: 0, skippedCount: 2 },
    elapsed: 0,
    pending: false,
    value: "0M",
    suffix: " · 2 skipped",
  },
  {
    name: "Pi-only",
    patch: { scope: "pi-only" } as const,
    elapsed: 0,
    pending: false,
    value: "320M",
    suffix: "; tools excluded",
  },
  {
    name: "some skipped",
    patch: { totalKb: 900 * 1024, skippedCount: 3 },
    elapsed: 0,
    pending: false,
    value: "900M",
    suffix: " · 3 skipped",
  },
  {
    name: "independent age at cutoff",
    patch: {},
    elapsed: 60_000,
    pending: false,
    value: "320M",
    suffix: "",
  },
  {
    name: "independent age past cutoff",
    patch: {},
    elapsed: 60_001,
    pending: false,
    value: "320M; stale",
    suffix: "",
  },
  {
    name: "pending wins over age",
    patch: {},
    elapsed: 61_000,
    pending: true,
    value: "320M; collection pending",
    suffix: "",
  },
])(
  "projects CLI wording for $name without putting its age or total into the primary value",
  ({ patch, elapsed, pending, value, suffix }) => {
    const memory = acceptMemoryAttempt(
      empty,
      { ...first, piMemory: piMemory({ measuredAtMs: now, ...patch }) },
      now,
    );
    const view = projectMemoryIndicator({ ...memory, pending }, now + elapsed);
    const cli = `CLI processes ${value} · not included in total${suffix}`;
    expect(view).toMatchObject({
      value: "96M",
      piValue: value,
      piQualification: `not included in total${suffix}`,
    });
    expect(view.copyText.split("\n")[3]).toBe(cli);
    expect(view.accessibleName.endsWith(cli)).toBe(true);
    if (!pending) expect(view.samples).toEqual(good.trend.samples);
  },
);

it.each([
  ["process-limit", "too many processes"],
  ["process-table", "process list unreadable"],
  ["app-identity", "app identity not verified"],
  ["overflow", "value too large"],
] satisfies [PiMemoryUnavailableReason, string][])(
  "qualifies unavailable CLI data for %s",
  (reason, wording) => {
    const memory = acceptMemoryAttempt(
      empty,
      {
        ...first,
        piMemory: piMemory({
          status: "unavailable",
          reason,
          totalKb: null,
          processCount: 0,
          measuredAtMs: null,
          appIdentity: null,
        }),
      },
      now,
    );
    const view = projectMemoryIndicator(memory, now);
    expect(view).toMatchObject({
      value: "96M",
      piValue: "unavailable",
      piQualification: `${wording} · not included in total`,
      samples: good.trend.samples,
    });
    expect(view.copyText).toContain(
      `CLI processes unavailable · ${wording} · not included in total`,
    );
  },
);
