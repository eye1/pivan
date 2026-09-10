import { describe, expect, it } from "vitest";
import {
  deriveKanbanVelocity,
  describeVelocityBucket,
  formatLeadTimeDuration,
} from "../lib/kanbanVelocity";
import { makeEpicSummary, makeTaskSummary, makeWorkspaceSummary } from "./factories";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

describe("deriveKanbanVelocity", () => {
  it("builds exactly 30 local daily buckets with zero filling, epic totals, slug detail, and lead-time stats", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          id: "E0007",
          slug: "repohub-gui",
          tasks: [
            makeTaskSummary({
              id: "T0001",
              statusText: "✅ Done",
              createdDate: "2026-07-19T10:00:00Z",
              completedAt: "2026-07-20T10:00:00Z",
            }),
            makeTaskSummary({
              id: "T0002",
              statusText: "✅ Done",
              createdDate: "2026-07-20T00:00:00Z",
              completedAt: "2026-07-20T12:00:00Z",
            }),
          ],
        }),
        makeEpicSummary({
          id: "E0001",
          slug: "harness-improvements",
          tasks: [
            makeTaskSummary({
              id: "T0003",
              statusText: "✅ Done",
              createdDate: "2026-07-20T09:30:00Z",
              completedAt: "2026-07-21T09:30:00Z",
            }),
          ],
        }),
      ],
    });

    const model = deriveKanbanVelocity(workspace, "daily", new Date(2026, 6, 21, 15, 0));

    expect(model.buckets).toHaveLength(30);
    expect(model.buckets[0].key).toBe("2026-06-22");
    expect(model.buckets[model.buckets.length - 1]?.key).toBe("2026-07-21");
    expect(model.buckets.filter((bucket) => bucket.total === 0).length).toBeGreaterThan(20);
    expect(model.grandTotal).toBe(3);
    expect(model.leadTime).toEqual({ medianMs: DAY_MS, includedCount: 3, excludedCount: 0 });
    expect(
      model.legend.map((entry) => [
        entry.epicId,
        entry.epicLabel,
        entry.epicSlug,
        entry.epicDetailLabel,
        entry.total,
      ]),
    ).toEqual([
      ["E0007", "E0007", "repohub-gui", "E0007 — repohub-gui", 2],
      ["E0001", "E0001", "harness-improvements", "E0001 — harness-improvements", 1],
    ]);
    expect(model.buckets.find((bucket) => bucket.key === "2026-07-20")?.segments).toEqual([
      {
        epicId: "E0007",
        epicLabel: "E0007",
        epicSlug: "repohub-gui",
        epicDetailLabel: "E0007 — repohub-gui",
        count: 2,
        color: "#7c3aed",
      },
    ]);
    expect(model.buckets.find((bucket) => bucket.key === "2026-07-20")?.leadTime).toEqual({
      medianMs: 18 * HOUR_MS,
      includedCount: 2,
      excludedCount: 0,
    });
  });

  it("builds 12 Monday-start weekly buckets across an ISO-week-year boundary", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          id: "E0007",
          tasks: [
            makeTaskSummary({
              id: "T0001",
              statusText: "✅ Done",
              completedAt: "2025-12-29T00:00:00",
            }),
            makeTaskSummary({
              id: "T0002",
              statusText: "✅ Done",
              completedAt: "2026-01-04T23:59:00",
            }),
            makeTaskSummary({
              id: "T0003",
              statusText: "✅ Done",
              completedAt: "2026-01-05T10:00:00",
            }),
          ],
        }),
      ],
    });

    const model = deriveKanbanVelocity(workspace, "weekly", new Date(2026, 0, 7, 12, 0));

    expect(model.buckets).toHaveLength(12);
    expect(model.buckets[model.buckets.length - 1]?.key).toBe("2026-01-05");
    expect(model.buckets.find((bucket) => bucket.key === "2025-12-29")?.total).toBe(2);
    expect(model.buckets.find((bucket) => bucket.key === "2026-01-05")?.total).toBe(1);
    expect(model.grandTotal).toBe(3);
  });

  it("uses calendar arithmetic around DST-adjacent days without duplicate keys", () => {
    const model = deriveKanbanVelocity(
      makeWorkspaceSummary(),
      "daily",
      new Date(2026, 2, 10, 12, 0),
    );

    expect(new Set(model.buckets.map((bucket) => bucket.key)).size).toBe(30);
    expect(model.buckets[model.buckets.length - 1]?.key).toBe("2026-03-10");
  });

  it("keeps slug detail optional while falling back to compact ID-only labels", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          id: "E0001",
          slug: "   ",
          tasks: [makeTaskSummary({ statusText: "✅ Done", completedAt: "2026-07-21T10:00:00" })],
        }),
        makeEpicSummary({
          id: "E0002",
          slug: "E0002",
          tasks: [makeTaskSummary({ statusText: "✅ Done", completedAt: "2026-07-21T11:00:00" })],
        }),
      ],
    });

    const model = deriveKanbanVelocity(workspace, "daily", new Date(2026, 6, 21, 12, 0));

    expect(
      model.legend.map((entry) => [entry.epicLabel, entry.epicSlug, entry.epicDetailLabel]),
    ).toEqual([
      ["E0001", null, "E0001"],
      ["E0002", "E0002", "E0002"],
    ]);
    expect(describeVelocityBucket(model.buckets[model.buckets.length - 1]!)).toContain(
      "E0001 1, E0002 1",
    );
  });

  it("omits ineligible, invalid, future, and out-of-range completions", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          id: "E0007",
          tasks: [
            makeTaskSummary({
              id: "T0001",
              statusText: "✅ Done",
              completedAt: "2026-07-21T10:00:00",
            }),
            makeTaskSummary({
              id: "T0002",
              statusText: "❌ Cancelled",
              completedAt: "2026-07-21T09:00:00",
            }),
            makeTaskSummary({
              id: "T0003",
              statusText: "🟡 In progress",
              completedAt: "2026-07-21T09:00:00",
            }),
            makeTaskSummary({ id: "T0004", statusText: "✅ Done", completedAt: "not-a-date" }),
            makeTaskSummary({
              id: "T0005",
              statusText: "✅ Done",
              completedAt: "2026-07-21T18:00:00",
            }),
            makeTaskSummary({
              id: "T0006",
              statusText: "✅ Done",
              completedAt: "2026-05-01T10:00:00",
            }),
          ],
        }),
      ],
    });

    const model = deriveKanbanVelocity(workspace, "daily", new Date(2026, 6, 21, 12, 0));

    expect(model.grandTotal).toBe(1);
    expect(model.unbucketedDoneCount).toBe(1);
    expect(model.legend).toHaveLength(1);
    expect(describeVelocityBucket(model.buckets[model.buckets.length - 1]!)).toContain(
      "1 task completed",
    );
  });

  it("computes bucket-wide and range-wide medians across epics while disclosing exclusions", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          id: "E0007",
          tasks: [
            makeTaskSummary({
              id: "T0001",
              statusText: "✅ Done",
              createdDate: "2026-07-20T00:00:00Z",
              completedAt: "2026-07-21T00:00:00Z",
            }),
            makeTaskSummary({
              id: "T0002",
              statusText: "✅ Done",
              createdDate: "2026-07-20T00:00:00Z",
              completedAt: "2026-07-21T12:00:00Z",
            }),
          ],
        }),
        makeEpicSummary({
          id: "E0001",
          tasks: [
            makeTaskSummary({
              id: "T0003",
              statusText: "✅ Done",
              createdDate: "2026-07-20T00:00:00Z",
              completedAt: "2026-07-21T06:00:00Z",
            }),
            makeTaskSummary({
              id: "T0004",
              statusText: "✅ Done",
              createdDate: "2026-07-21",
              completedAt: "2026-07-21T07:00:00Z",
            }),
          ],
        }),
      ],
    });

    const model = deriveKanbanVelocity(workspace, "daily", new Date(2026, 6, 21, 18, 0));
    const bucket = model.buckets[model.buckets.length - 1]!;

    expect(bucket.total).toBe(4);
    expect(bucket.leadTime).toEqual({
      medianMs: 30 * HOUR_MS,
      includedCount: 3,
      excludedCount: 1,
    });
    expect(model.leadTime).toEqual(bucket.leadTime);
    expect(describeVelocityBucket(bucket)).toContain(
      "median lead time unavailable — fewer than 5 tickets (3 tickets, 1 ticket excluded)",
    );
    expect(describeVelocityBucket(bucket)).not.toContain("median lead time 1800 min");
  });

  it("displays bucket median lead time once the bucket has five eligible samples", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          id: "E0007",
          tasks: Array.from({ length: 5 }, (_, index) =>
            makeTaskSummary({
              id: `T00${index + 1}`,
              statusText: "✅ Done",
              createdDate: `2026-07-20T0${index}:00:00Z`,
              completedAt: `2026-07-21T0${index}:00:00Z`,
            }),
          ),
        }),
      ],
    });

    const model = deriveKanbanVelocity(workspace, "daily", new Date(2026, 6, 21, 18, 0));
    const bucket = model.buckets[model.buckets.length - 1]!;

    expect(bucket.total).toBe(5);
    expect(bucket.leadTime).toEqual({
      medianMs: DAY_MS,
      includedCount: 5,
      excludedCount: 0,
    });
    expect(describeVelocityBucket(bucket)).toContain(
      "median lead time 1440 min (5 tickets, 0 tickets excluded)",
    );
  });

  it.each(["daily", "weekly"] as const)(
    "describes ticket populations accessibly in %s mode",
    (mode) => {
      const model = deriveKanbanVelocity(
        makeWorkspaceSummary(),
        mode,
        new Date(2026, 6, 21, 18, 0),
      );
      const bucket = model.buckets[model.buckets.length - 1]!;
      const cases = [
        [0, 0, "unavailable (0 tickets, 0 tickets excluded)"],
        [1, 1, "unavailable — fewer than 5 tickets (1 ticket, 1 ticket excluded)"],
        [2, 2, "unavailable — fewer than 5 tickets (2 tickets, 2 tickets excluded)"],
        [4, 0, "unavailable — fewer than 5 tickets (4 tickets, 0 tickets excluded)"],
        [5, 2, "1440 min (5 tickets, 2 tickets excluded)"],
      ] as const;

      for (const [includedCount, excludedCount, expected] of cases) {
        const text = describeVelocityBucket({
          ...bucket,
          leadTime: { medianMs: includedCount ? DAY_MS : null, includedCount, excludedCount },
        });
        expect(text).toContain(`median lead time ${expected}`);
        expect(text).not.toMatch(/\bsamples?\b/i);
      }
    },
  );

  it("excludes missing, malformed, date-only, and inverted creation values while retaining bars", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          tasks: [
            makeTaskSummary({
              id: "T0001",
              statusText: "✅ Done",
              createdDate: null,
              completedAt: "2026-07-21T09:00:00Z",
            }),
            makeTaskSummary({
              id: "T0002",
              statusText: "✅ Done",
              createdDate: "not-a-date",
              completedAt: "2026-07-21T10:00:00Z",
            }),
            makeTaskSummary({
              id: "T0003",
              statusText: "✅ Done",
              createdDate: "2026-07-21",
              completedAt: "2026-07-21T11:00:00Z",
            }),
            makeTaskSummary({
              id: "T0004",
              statusText: "✅ Done",
              createdDate: "2026-07-22T00:00:00Z",
              completedAt: "2026-07-21T12:00:00Z",
            }),
          ],
        }),
      ],
    });

    const model = deriveKanbanVelocity(workspace, "daily", new Date(2026, 6, 21, 18, 0));
    const bucket = model.buckets[model.buckets.length - 1]!;

    expect(bucket.total).toBe(4);
    expect(bucket.leadTime).toEqual({ medianMs: null, includedCount: 0, excludedCount: 4 });
    expect(model.leadTime).toEqual({ medianMs: null, includedCount: 0, excludedCount: 4 });
  });

  it("keeps colors stable across mode changes and omits zero-contribution epics from the legend", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({ id: "E0001", tasks: [] }),
        makeEpicSummary({
          id: "E0007",
          tasks: [makeTaskSummary({ statusText: "✅ Done", completedAt: "2026-07-20T10:00:00" })],
        }),
      ],
    });

    const daily = deriveKanbanVelocity(workspace, "daily", new Date(2026, 6, 21, 12, 0));
    const weekly = deriveKanbanVelocity(workspace, "weekly", new Date(2026, 6, 21, 12, 0));

    expect(daily.legend.map((entry) => entry.epicId)).toEqual(["E0007"]);
    expect(daily.legend[0].color).toBe(weekly.legend[0].color);
  });

  it("returns a no-data model for null workspaces", () => {
    const model = deriveKanbanVelocity(null, "daily", new Date(2026, 6, 21, 12, 0));

    expect(model.buckets).toHaveLength(30);
    expect(model.grandTotal).toBe(0);
    expect(model.leadTime).toEqual({ medianMs: null, includedCount: 0, excludedCount: 0 });
    expect(model.legend).toEqual([]);
  });

  it("formats lead-time durations as rounded whole minutes", () => {
    expect(formatLeadTimeDuration(0)).toBe("0 min");
    expect(formatLeadTimeDuration(90 * 1000)).toBe("2 min");
    expect(formatLeadTimeDuration(90 * 60 * 1000)).toBe("90 min");
    expect(formatLeadTimeDuration(12 * HOUR_MS)).toBe("720 min");
    expect(formatLeadTimeDuration(DAY_MS)).toBe("1440 min");
    expect(formatLeadTimeDuration(36 * HOUR_MS)).toBe("2160 min");
    expect(formatLeadTimeDuration(null)).toBeNull();
  });
});
