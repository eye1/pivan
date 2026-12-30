import { describe, expect, it } from "vitest";
import {
  deriveSessionCost,
  describeSessionCostBucket,
  formatCost,
} from "../features/kanban/model/kanbanSessionCost";
import { deriveKanbanVelocity } from "../features/kanban/model/kanbanVelocity";
import type { SessionCostDay, SessionCostType } from "../shared/sessionCost";

const now = new Date(2026, 6, 21, 12, 0);

function day(
  date: string,
  type: SessionCostType,
  knownCostUsd: number | null,
  incomplete = false,
  model: string | null = "p/m",
): SessionCostDay {
  return { date, type, model, knownCostUsd, incomplete };
}

const days = [
  day("2026-07-13", "other", 4),
  day("2026-07-13", "planning", 1),
  day("2026-07-19", "implementation", 2),
  day("2026-07-20", "implementation", 3, true),
  day("2026-07-20", "duty", null, true),
  day("2025-01-01", "review", 100),
];

function derive(mode: "daily" | "weekly" | "monthly", completeFrom: string | null = null) {
  const { buckets } = deriveKanbanVelocity(null, mode, now);
  return deriveSessionCost(days, buckets, mode, completeFrom);
}

describe("session cost buckets", () => {
  it("adds the same days into days, weeks and months within the period", () => {
    for (const mode of ["daily", "weekly", "monthly"] as const) {
      const model = derive(mode);
      expect(model.known).toBe(10);
      expect(model.buckets.reduce((sum, bucket) => sum + (bucket.known ?? 0), 0)).toBe(10);
    }
    const weeks = derive("weekly").buckets.filter((bucket) => bucket.entries.length);
    expect(weeks.map((bucket) => [bucket.key, bucket.known])).toEqual([
      ["2026-07-13", 7],
      ["2026-07-20", 3],
    ]);
  });

  it("keeps one type order and leaves out types without cost in the period", () => {
    expect(derive("monthly").legend.map((entry) => entry.label)).toEqual([
      "Planning",
      "Implementation",
      "Duty",
      "Other",
    ]);
  });

  it("words partial and unknown cost as the Sessions card does", () => {
    const model = derive("daily");
    const partial = model.buckets.find((bucket) => bucket.key === "2026-07-20")!;
    expect(formatCost(model)).toBe("$10.00 + unknown");
    expect(partial.entries.map(formatCost)).toEqual(["$3.00 + unknown", "Unknown"]);
    expect(model.partialBuckets).toBe(1);
  });

  it("marks buckets that start before the complete-from date", () => {
    const model = derive("weekly", "2026-07-15");
    const pending = model.buckets.filter((bucket) => bucket.pending).map((bucket) => bucket.key);
    expect(pending).toContain("2026-07-13");
    expect(pending).not.toContain("2026-07-20");
    expect(describeSessionCostBucket(model.buckets[10]!)).toContain("still being added");
  });
});

describe("session cost by model", () => {
  const { buckets } = deriveKanbanVelocity(null, "monthly", now);
  const of = (model: string | null, usd: number | null) =>
    day("2026-07-13", "review", usd, false, model);
  const byModel = (own: SessionCostDay[]) =>
    deriveSessionCost(own, buckets, "monthly", null, "model");

  it("shows the top eight over the period, then other and unknown", () => {
    const own = [
      of(null, 1000),
      ...Array.from({ length: 10 }, (_, index) => of(`p/model-${index}`, index + 1)),
      day("2026-06-02", "duty", 20, false, "p/model-0"),
    ];
    const model = byModel(own);
    expect(model.legend.map((entry) => [entry.label, entry.known])).toEqual([
      ["model-0", 21],
      ["model-9", 10],
      ["model-8", 9],
      ["model-7", 8],
      ["model-6", 7],
      ["model-5", 6],
      ["model-4", 5],
      ["model-3", 4],
      ["Other models", 5],
      ["Unknown model", 1000],
    ]);
    expect(new Set(model.legend.map((entry) => entry.color)).size).toBe(10);
    expect(model.known).toBe(model.legend.reduce((sum, entry) => sum + entry.known!, 0));
    expect(model.known).toBe(deriveSessionCost(own, buckets, "monthly", null).known);
  });

  it("breaks ties by name and names the provider only for two alike", () => {
    const model = byModel([of("b/same", 1), of("a/same", 1), of("a/vendor/other", 1)]);
    expect(model.legend.map((entry) => entry.label)).toEqual([
      "same (a)",
      "vendor/other",
      "same (b)",
    ]);
  });
});
