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
): SessionCostDay {
  return { date, type, knownCostUsd, incomplete };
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
    const weeks = derive("weekly").buckets.filter((bucket) => bucket.types.length);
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
    expect(partial.types.map(formatCost)).toEqual(["$3.00 + unknown", "Unknown"]);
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
